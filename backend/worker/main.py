"""Worker de traitement audio (séparation de pistes avec Demucs, sur CPU).

Lancement : uv run arq worker.main.WorkerSettings

Règle d'architecture : le worker ne touche jamais la base de données.
Il lit ses tâches dans Redis, travaille sur les fichiers, et signale l'avancement à l'API.
"""

import asyncio
import logging
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any, ClassVar

import httpx
from arq.connections import RedisSettings

from app.config import settings
from app.constants import DEMUCS_MODEL, STEMS
from app.storage import stems_dir, upload_path
from worker.tempo import detect_tempo

log = logging.getLogger("worker")


async def report(song_id: str, status: str, *, kind: str = "status", **extra: Any) -> bool:
    """Signale l'avancement à l'API. kind : "status" (séparation) ou "tempo".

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


def run_demucs(song_id: str, filename: str) -> list[str]:
    """Sépare le morceau en 6 pistes MP3 et les range dans storage/stems/<song_id>/."""
    source = upload_path(filename)
    with tempfile.TemporaryDirectory() as tmp:
        command = [
            sys.executable,
            "-m",
            "demucs",
            "-n",
            DEMUCS_MODEL,
            "-d",
            "cpu",
            "--mp3",
            "--mp3-bitrate",
            "192",
            "-o",
            tmp,
            str(source),
        ]
        result = subprocess.run(command, check=False, capture_output=True, text=True)
        if result.returncode != 0:
            raise RuntimeError(f"Demucs a échoué : {result.stderr[-2000:]}")

        produced = Path(tmp) / DEMUCS_MODEL / source.stem
        dest = stems_dir(song_id)
        dest.mkdir(parents=True, exist_ok=True)
        for stem in STEMS:
            shutil.move(produced / f"{stem}.mp3", dest / f"{stem}.mp3")
    return list(STEMS)


async def separate_song(ctx: dict[str, Any], song_id: str, filename: str) -> None:
    log.info("Séparation du morceau %s", song_id)
    if not await report(song_id, "processing"):
        return
    try:
        stems = await asyncio.to_thread(run_demucs, song_id, filename)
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
        bpm, beat_offset = await asyncio.to_thread(detect_tempo, upload_path(filename))
    except Exception:
        log.exception("Échec de l'analyse du tempo du morceau %s", song_id)
        await report(song_id, "failed", kind="tempo")
        return
    if not await report(song_id, "done", kind="tempo", bpm=bpm, beat_offset=beat_offset):
        return
    log.info("Tempo du morceau %s : %s BPM", song_id, bpm)


class WorkerSettings:
    functions: ClassVar = [separate_song, analyze_tempo]
    redis_settings = RedisSettings.from_dsn(settings.redis_url)
    # Une seule séparation à la fois : Demucs consomme beaucoup de RAM et de CPU.
    max_jobs = 1
    job_timeout = 30 * 60
    # Windows ne gère pas les signaux Unix utilisés par arq pour l'arrêt propre.
    handle_signals = sys.platform != "win32"
