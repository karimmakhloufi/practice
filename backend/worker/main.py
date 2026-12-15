"""Worker de traitement audio : séparation de pistes avec Demucs (sur GPU chez Modal, ou sur
CPU en secours), tempo, sections et paroles.

Lancement : uv run arq worker.main.WorkerSettings

Règle d'architecture : le worker ne touche jamais la base de données.
Il lit ses tâches dans Redis, travaille sur les fichiers, et signale l'avancement à l'API.
"""

import asyncio
import logging
import re
import shutil
import subprocess
import sys
import tempfile
from collections import deque
from pathlib import Path
from typing import Any, ClassVar

import httpx
import modal
from arq.connections import RedisSettings

from app.config import settings
from app.constants import STEMS
from app.storage import stem_path, stems_dir, upload_path
from worker.lyrics import find_lyrics
from worker.modal_separation import APP_NAME as MODAL_APP
from worker.modal_separation import FUNCTION_NAME as MODAL_FUNCTION
from worker.sections import detect_sections
from worker.tempo import detect_beats, mean_bpm

log = logging.getLogger("worker")

# Avancement écrit par worker.separation : « progress 45 ».
PROGRESS_RE = re.compile(r"progress (\d{1,3})$")
# Dossier backend/, d'où le sous-processus importe worker.separation.
BACKEND_DIR = Path(__file__).resolve().parent.parent
# Lignes de Demucs gardées pour le message d'erreur.
ERROR_LINES = 30
# Signal envoyé par le noyau Linux quand il manque de mémoire (signal.SIGKILL n'existe pas sous Windows).
SIGKILL = 9


async def report(song_id: str, status: str, *, kind: str = "status", **extra: Any) -> bool:
    """Signale l'avancement à l'API. kind : "status" (séparation), "tempo", "sections" ou "lyrics".

    Renvoie False si le morceau n'existe plus (supprimé pendant le traitement).
    """
    async with httpx.AsyncClient(base_url=settings.api_url, timeout=30) as client:
        response = await client.post(
            f"/internal/songs/{song_id}/{kind}",
            json={"status": status, **extra},
            headers={"X-Worker-Token": settings.worker_token},
        )
        if response.status_code == httpx.codes.NOT_FOUND:
            log.info("Morceau %s supprimé entre-temps", song_id)
            return False
        response.raise_for_status()
        return True


def report_progress(song_id: str, percent: int) -> None:
    """Envoie l'avancement à l'API (appelé depuis le thread de Demucs, d'où le client synchrone).

    Un échec n'interrompt pas la séparation : seul l'affichage de l'avancement en pâtit.
    """
    try:
        httpx.post(
            f"{settings.api_url}/internal/songs/{song_id}/status",
            json={"status": "processing", "progress": percent},
            headers={"X-Worker-Token": settings.worker_token},
            timeout=10,
        ).raise_for_status()
    except httpx.HTTPError as exc:
        log.warning("Avancement du morceau %s non transmis : %s", song_id, exc)


def demucs_error(returncode: int, output: str) -> str:
    """Message d'erreur lisible : code de sortie et dernières lignes utiles de Demucs."""
    if returncode == -SIGKILL:
        reason = "processus tué par le système (mémoire insuffisante ?)"
    elif returncode < 0:
        reason = f"processus arrêté par le signal {-returncode}"
    else:
        reason = f"code de sortie {returncode}"
    return f"Demucs a échoué ({reason}) : {output[-2000:]}".rstrip(" :")


def run_demucs(song_id: str, filename: str) -> list[str]:
    """Sépare le morceau en 6 pistes MP3 et les range dans storage/stems/<song_id>/.

    La séparation tourne dans un sous-processus (worker.separation, économe en mémoire) :
    toute sa mémoire est rendue au système à la fin, et s'il manque de RAM, seul lui est tué.
    Sa sortie est lue au fil de l'eau : les lignes « progress N » donnent l'avancement,
    les autres servent au message d'erreur.
    """
    source = upload_path(filename)
    with tempfile.TemporaryDirectory() as tmp:
        command = [sys.executable, "-m", "worker.separation", str(source.resolve()), tmp]
        process = subprocess.Popen(
            command,
            cwd=BACKEND_DIR,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
        )
        messages: deque[str] = deque(maxlen=ERROR_LINES)
        last_percent = -1
        assert process.stdout is not None
        for line in process.stdout:
            match = PROGRESS_RE.match(line.strip())
            if match is None:
                if line.strip():
                    messages.append(line.rstrip())
                continue
            percent = int(match.group(1))
            if percent != last_percent:
                last_percent = percent
                report_progress(song_id, percent)
        returncode = process.wait()
        if returncode != 0:
            raise RuntimeError(demucs_error(returncode, "\n".join(messages)))

        produced = Path(tmp)
        dest = stems_dir(song_id)
        dest.mkdir(parents=True, exist_ok=True)
        for stem in STEMS:
            shutil.move(produced / f"{stem}.mp3", dest / f"{stem}.mp3")
    return list(STEMS)


def run_modal(song_id: str, filename: str) -> list[str]:
    """Sépare le morceau sur GPU chez Modal et range les pistes dans storage/stems/<song_id>/.

    La fonction distante (worker.modal_separation, à déployer) renvoie l'avancement au fur et
    à mesure, puis chaque piste en MP3. Les pistes ne sont écrites qu'une fois toutes reçues.
    """
    source = upload_path(filename)
    remote = modal.Function.from_name(MODAL_APP, MODAL_FUNCTION)
    stems: dict[str, bytes] = {}
    last_percent = -1
    for item in remote.remote_gen(source.read_bytes(), source.suffix.lower()):
        if item[0] == "progress":
            percent = item[1]
            if percent != last_percent:
                last_percent = percent
                report_progress(song_id, percent)
        else:
            _, name, data = item
            stems[name] = data
    missing = [stem for stem in STEMS if stem not in stems]
    if missing:
        raise RuntimeError(f"Pistes manquantes dans la réponse de Modal : {', '.join(missing)}")

    dest = stems_dir(song_id)
    dest.mkdir(parents=True, exist_ok=True)
    for stem in STEMS:
        (dest / f"{stem}.mp3").write_bytes(stems[stem])
    return list(STEMS)


def run_separation(song_id: str, filename: str) -> list[str]:
    """Sépare chez Modal si c'est le réglage, et repasse sur le CPU si Modal échoue
    (pas de jeton, fonction non déployée, service indisponible, crédit épuisé…)."""
    if settings.separation == "modal":
        try:
            return run_modal(song_id, filename)
        except Exception:
            log.exception(
                "Séparation sur Modal impossible (morceau %s) : repli sur le CPU", song_id
            )
            report_progress(song_id, 0)
    return run_demucs(song_id, filename)


async def separate_song(ctx: dict[str, Any], song_id: str, filename: str) -> None:
    log.info("Séparation du morceau %s", song_id)
    if not await report(song_id, "processing"):
        return
    try:
        stems = await asyncio.to_thread(run_separation, song_id, filename)
    except Exception as exc:
        log.exception("Échec de la séparation du morceau %s", song_id)
        await report(song_id, "failed", error=str(exc)[:2000])
        return
    if not await report(song_id, "ready", stems=stems):
        # Morceau supprimé pendant la séparation : on ne laisse pas de pistes orphelines.
        shutil.rmtree(stems_dir(song_id), ignore_errors=True)
        return
    log.info("Morceau %s prêt", song_id)


async def analyze_tempo(ctx: dict[str, Any], song_id: str, filename: str) -> None:
    log.info("Analyse du tempo du morceau %s", song_id)
    try:
        beats, hints = await asyncio.to_thread(detect_beats, upload_path(filename))
    except Exception:
        log.exception("Échec de l'analyse du tempo du morceau %s", song_id)
        await report(song_id, "failed", kind="tempo")
        return
    if not await report(song_id, "done", kind="tempo", beats=beats, downbeat_hints=hints):
        return
    log.info(
        "Tempo du morceau %s : %d temps, %s BPM en moyenne", song_id, len(beats), mean_bpm(beats)
    )


async def analyze_sections(
    ctx: dict[str, Any], song_id: str, filename: str, beats: list[float], downbeats: list[int]
) -> None:
    """Propose des sections, sur la grille donnée, avec la piste vocale si elle existe déjà."""
    log.info("Détection des sections du morceau %s", song_id)
    vocals = stem_path(song_id, "vocals")
    try:
        sections = await asyncio.to_thread(
            detect_sections, upload_path(filename), beats, downbeats, vocals
        )
    except Exception:
        log.exception("Échec de la détection des sections du morceau %s", song_id)
        await report(song_id, "failed", kind="sections")
        return
    if await report(song_id, "done", kind="sections", sections=sections):
        names = ", ".join(section["name"] for section in sections)
        log.info("Sections du morceau %s : %s", song_id, names)


async def analyze_lyrics(
    ctx: dict[str, Any], song_id: str, title: str, artist: str | None, duration: float | None
) -> None:
    """Cherche les paroles sur LRCLIB et les cale sur le chant (piste vocale, si elle existe)."""
    log.info("Recherche des paroles du morceau %s", song_id)
    vocals = stem_path(song_id, "vocals")
    try:
        lyrics = await asyncio.to_thread(find_lyrics, title, artist, duration, vocals)
    except Exception:
        log.exception("Échec de la recherche des paroles du morceau %s", song_id)
        await report(song_id, "failed", kind="lyrics")
        return
    if lyrics is None:
        log.info("Paroles introuvables pour le morceau %s", song_id)
        await report(song_id, "not_found", kind="lyrics")
        return
    if await report(song_id, "done", kind="lyrics", lyrics=lyrics):
        log.info(
            "Paroles du morceau %s : %d lignes (%s)",
            song_id,
            len(lyrics["lines"]),
            lyrics["timing"],
        )


class WorkerSettings:
    functions: ClassVar = [separate_song, analyze_tempo, analyze_sections, analyze_lyrics]
    redis_settings = RedisSettings.from_dsn(settings.redis_url)
    # Une seule séparation à la fois : Demucs consomme beaucoup de RAM et de CPU.
    max_jobs = 1
    job_timeout = 30 * 60
    # Windows ne gère pas les signaux Unix utilisés par arq pour l'arrêt propre.
    handle_signals = sys.platform != "win32"
