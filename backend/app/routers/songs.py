import hashlib
import shutil
import uuid
from pathlib import Path

import mutagen
from fastapi import APIRouter, HTTPException, Request, Response, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import CurrentUser
from app.bars import group_bars, regroup
from app.constants import ALLOWED_EXTENSIONS, STEMS
from app.db import SessionDep
from app.jobs import enqueue_lyrics, enqueue_sections, enqueue_separation, enqueue_tempo
from app.models import Setlist, Song, User, grid_is_manual
from app.schemas import SongOut, SongUpdate
from app.storage import stem_path, stems_dir, upload_path

router = APIRouter(prefix="/api/songs", tags=["songs"])

CHUNK_SIZE = 1024 * 1024


async def _get_song(song_id: uuid.UUID, user: User, session: AsyncSession) -> Song:
    """Morceau de la bibliothèque de l'utilisateur ; ceux des autres sont introuvables (404)."""
    song = await session.get(Song, song_id)
    if song is None or song.owner_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Morceau introuvable")
    return song


def _read_tags(path: Path) -> tuple[str | None, str | None, float | None]:
    """Lit titre, artiste et durée dans les tags du fichier (ID3, Vorbis, MP4…)."""
    try:
        audio = mutagen.File(path, easy=True)
    except mutagen.MutagenError:
        return None, None, None
    if audio is None:
        return None, None, None
    tags = audio.tags or {}

    def first(key: str) -> str | None:
        values = tags.get(key)
        if not values:
            return None
        return str(values[0]).strip() or None

    duration = getattr(audio.info, "length", None)
    return first("title"), first("artist"), duration


@router.post("", response_model=SongOut, status_code=status.HTTP_201_CREATED)
async def upload_song(
    file: UploadFile, request: Request, response: Response, user: CurrentUser, session: SessionDep
) -> Song:
    original_name = file.filename or "morceau"
    ext = Path(original_name).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            f"Format non pris en charge. Formats acceptés : {', '.join(sorted(ALLOWED_EXTENSIONS))}",
        )

    # Écriture sur disque en calculant l'empreinte au passage.
    stored_name = f"{uuid.uuid4().hex}{ext}"
    dest = upload_path(stored_name)
    digest = hashlib.sha256()
    with dest.open("wb") as out:
        while chunk := await file.read(CHUNK_SIZE):
            digest.update(chunk)
            out.write(chunk)
    sha256 = digest.hexdigest()

    try:
        # Même fichier déjà dans la bibliothèque : on renvoie le morceau existant.
        existing = await session.scalar(
            select(Song).where(Song.owner_id == user.id, Song.sha256 == sha256)
        )
        if existing is not None:
            dest.unlink(missing_ok=True)
            response.status_code = status.HTTP_200_OK
            return existing

        title, artist, duration = _read_tags(dest)
        song = Song(
            owner_id=user.id,
            title=title or Path(original_name).stem,
            artist=artist,
            duration_s=duration,
            sha256=sha256,
            filename=stored_name,
        )
        session.add(song)
        await session.commit()
    except Exception:
        # Échec avant l'enregistrement en base : on ne laisse pas de fichier orphelin.
        dest.unlink(missing_ok=True)
        raise
    # Le worker traite une tâche à la fois, dans l'ordre : le tempo (rapide) d'abord, puis la
    # séparation, et les paroles après, pour les caler sur la piste vocale. La détection des
    # sections, lancée à la fin de l'analyse du tempo, passe elle aussi après la séparation.
    await enqueue_tempo(song, request, session)
    await enqueue_separation(song, request, session)
    await enqueue_lyrics(song, request, session)
    return song


@router.get("", response_model=list[SongOut])
async def list_songs(user: CurrentUser, session: SessionDep) -> list[Song]:
    result = await session.scalars(
        select(Song).where(Song.owner_id == user.id).order_by(Song.created_at.desc())
    )
    return list(result)


@router.get("/{song_id}", response_model=SongOut)
async def get_song(song_id: uuid.UUID, user: CurrentUser, session: SessionDep) -> Song:
    return await _get_song(song_id, user, session)


def _change_beats_per_bar(song: Song, beats_per_bar: int) -> bool:
    """Change la signature et regroupe les grilles en mesures.

    La grille détectée est regroupée d'après les temps forts trouvés par l'analyse ; une grille
    réglée à la main garde ses débuts de section. Renvoie True s'il faut relancer l'analyse :
    morceau analysé avant que l'analyse ne garde ses temps forts.
    """
    old = song.beats_per_bar
    if beats_per_bar == old:
        return False
    manual = grid_is_manual(song)
    song.beats_per_bar = beats_per_bar
    reanalyze = False
    if song.beats_detected is not None:
        count = len(song.beats_detected)
        if song.downbeat_hints is not None:
            song.downbeats_detected = group_bars(song.downbeat_hints, count, beats_per_bar)
        else:
            # En attendant la nouvelle analyse : mêmes débuts de section, nouvelle signature.
            song.downbeats_detected = regroup(
                song.downbeats_detected or [], count, old, beats_per_bar
            )
            reanalyze = song.tempo_status != "queued"
    if manual:
        song.downbeats = regroup(song.downbeats or [], len(song.beats or []), old, beats_per_bar)
    else:
        song.beats = song.beats_detected
        song.downbeats = song.downbeats_detected
    return reanalyze


@router.patch("/{song_id}", response_model=SongOut)
async def update_song(
    song_id: uuid.UUID,
    update: SongUpdate,
    request: Request,
    user: CurrentUser,
    session: SessionDep,
) -> Song:
    song = await _get_song(song_id, user, session)
    if "beats" in update.model_fields_set:
        if update.beats is None:
            song.beats = song.beats_detected
            song.downbeats = song.downbeats_detected
        else:
            song.beats = update.beats
            song.downbeats = update.downbeats
    if update.lyrics_offset is not None:
        song.lyrics_offset = round(update.lyrics_offset, 3)
    if update.mix is not None:
        song.mix = {name: stem.model_dump() for name, stem in update.mix.items()}
    if update.sections is not None:
        sections = sorted(update.sections, key=lambda section: section.start)
        song.sections = [section.model_dump() for section in sections]
    reanalyze = False
    if update.beats_per_bar is not None:
        reanalyze = _change_beats_per_bar(song, update.beats_per_bar)
    await session.commit()
    if reanalyze:
        await enqueue_tempo(song, request, session)
    return song


@router.delete("/{song_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_song(song_id: uuid.UUID, user: CurrentUser, session: SessionDep) -> None:
    """Supprime le morceau, son fichier importé et ses pistes séparées.

    Une tâche du worker encore en cours sur ce morceau échouera proprement :
    l'API lui répond 404 et le worker nettoie les pistes qu'il aurait produites.
    """
    song = await _get_song(song_id, user, session)
    filename = song.filename
    # Le morceau quitte les setlists où il figurait.
    key = str(song_id)
    for setlist in await session.scalars(select(Setlist).where(Setlist.owner_id == user.id)):
        if key in setlist.song_ids:
            setlist.song_ids = [i for i in setlist.song_ids if i != key]
    await session.delete(song)
    await session.commit()
    upload_path(filename).unlink(missing_ok=True)
    shutil.rmtree(stems_dir(str(song_id)), ignore_errors=True)


@router.post("/{song_id}/analyze", response_model=SongOut)
async def analyze_song(
    song_id: uuid.UUID, request: Request, user: CurrentUser, session: SessionDep
) -> Song:
    """Relance la détection du tempo."""
    song = await _get_song(song_id, user, session)
    if song.tempo_status == "queued":
        raise HTTPException(status.HTTP_409_CONFLICT, "Analyse déjà en cours")
    await enqueue_tempo(song, request, session)
    return song


@router.post("/{song_id}/sections/detect", response_model=SongOut)
async def detect_sections(
    song_id: uuid.UUID, request: Request, user: CurrentUser, session: SessionDep
) -> Song:
    """Relance la détection des sections : ses propositions remplacent les sections actuelles."""
    song = await _get_song(song_id, user, session)
    if song.sections_status == "queued":
        raise HTTPException(status.HTTP_409_CONFLICT, "Détection déjà en cours")
    if not song.beats or not song.downbeats:
        raise HTTPException(status.HTTP_409_CONFLICT, "Il faut d'abord la grille des temps")
    song.sections = []
    await enqueue_sections(song, request, session)
    return song


@router.post("/{song_id}/lyrics/fetch", response_model=SongOut)
async def fetch_lyrics(
    song_id: uuid.UUID, request: Request, user: CurrentUser, session: SessionDep
) -> Song:
    """Relance la recherche des paroles sur internet et leur calage sur le chant."""
    song = await _get_song(song_id, user, session)
    if song.lyrics_status == "queued":
        raise HTTPException(status.HTTP_409_CONFLICT, "Recherche déjà en cours")
    await enqueue_lyrics(song, request, session)
    return song


@router.get("/{song_id}/audio")
async def get_song_audio(
    song_id: uuid.UUID, user: CurrentUser, session: SessionDep
) -> FileResponse:
    song = await _get_song(song_id, user, session)
    return FileResponse(upload_path(song.filename))


@router.get("/{song_id}/stems/{stem}")
async def get_stem(
    song_id: uuid.UUID, stem: str, user: CurrentUser, session: SessionDep
) -> FileResponse:
    song = await _get_song(song_id, user, session)
    if stem not in STEMS or stem not in song.stems:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Piste introuvable")
    return FileResponse(stem_path(str(song.id), stem), media_type="audio/mpeg")


@router.post("/{song_id}/separate", response_model=SongOut)
async def separate_song(
    song_id: uuid.UUID, request: Request, user: CurrentUser, session: SessionDep
) -> Song:
    """Met la séparation des pistes dans la file de tâches du worker."""
    song = await _get_song(song_id, user, session)
    if song.status in ("queued", "processing"):
        raise HTTPException(status.HTTP_409_CONFLICT, "Séparation déjà en cours")
    if song.status == "ready":
        return song

    await enqueue_separation(song, request, session)
    return song
