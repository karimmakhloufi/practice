"""Routes appelées uniquement par le worker.

Le worker ne touche jamais la base : il signale l'avancement ici, et c'est l'API qui écrit.
En production, ces routes ne doivent pas être exposées publiquement par le reverse proxy.
"""

import secrets
import uuid

from fastapi import APIRouter, Depends, Header, HTTPException, Request, status

from app.bars import group_bars
from app.config import settings
from app.db import SessionDep
from app.jobs import enqueue_lyrics, enqueue_sections
from app.models import Song, grid_is_manual, sections_are_manual
from app.schemas import LyricsUpdate, SectionsUpdate, SongOut, StatusUpdate, TempoUpdate
from app.sections import follow_beats

router = APIRouter(prefix="/internal", tags=["internal"], include_in_schema=False)


def check_worker_token(x_worker_token: str = Header()) -> None:
    if not secrets.compare_digest(x_worker_token, settings.worker_token):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Jeton du worker invalide")


@router.post(
    "/songs/{song_id}/status",
    response_model=SongOut,
    dependencies=[Depends(check_worker_token)],
)
async def update_song_status(
    song_id: uuid.UUID, update: StatusUpdate, request: Request, session: SessionDep
) -> Song:
    song = await session.get(Song, song_id)
    if song is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Morceau introuvable")

    song.status = update.status
    song.error = update.error
    song.progress = update.progress if update.status == "processing" else None
    if update.status == "ready":
        song.stems = update.stems
    await session.commit()
    # La piste vocale aide beaucoup à trouver les sections : on les redétecte, sauf si elles ont
    # été retouchées à la main.
    if (
        update.status == "ready"
        and song.beats
        and song.downbeats
        and song.sections_status != "queued"
        and not sections_are_manual(song)
    ):
        await enqueue_sections(song, request, session)
    # Paroles trouvées mais pas encore calées sur le chant : on les cale avec la piste vocale.
    if (
        update.status == "ready"
        and song.lyrics_status == "done"
        and song.lyrics is not None
        and not song.lyrics.get("aligned")
    ):
        await enqueue_lyrics(song, request, session)
    return song


@router.post(
    "/songs/{song_id}/tempo",
    response_model=SongOut,
    dependencies=[Depends(check_worker_token)],
)
async def update_song_tempo(
    song_id: uuid.UUID, update: TempoUpdate, request: Request, session: SessionDep
) -> Song:
    song = await session.get(Song, song_id)
    if song is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Morceau introuvable")

    song.tempo_status = update.status
    if update.status == "done" and update.beats is not None:
        # Regroupement en mesures selon la signature actuelle du morceau, réglée par l'utilisateur
        # éventuellement pendant l'analyse.
        hints = update.downbeat_hints or []
        downbeats = group_bars(hints, len(update.beats), song.beats_per_bar)
        # On ne remplace pas une grille déjà réglée à la main.
        if not grid_is_manual(song):
            # Les sections posées sur un temps suivent la nouvelle grille (les détectées aussi,
            # pour que des sections non retouchées le restent).
            song.sections = follow_beats(song.sections, song.beats or [], update.beats)
            if song.sections_detected is not None:
                song.sections_detected = follow_beats(
                    song.sections_detected, song.beats or [], update.beats
                )
            song.beats = update.beats
            song.downbeats = downbeats
        song.beats_detected = update.beats
        song.downbeats_detected = downbeats
        song.downbeat_hints = hints
    await session.commit()
    # Première grille du morceau : on propose des sections.
    if update.status == "done" and song.sections_status == "none" and not song.sections:
        await enqueue_sections(song, request, session)
    return song


@router.post(
    "/songs/{song_id}/sections",
    response_model=SongOut,
    dependencies=[Depends(check_worker_token)],
)
async def update_song_sections(
    song_id: uuid.UUID, update: SectionsUpdate, session: SessionDep
) -> Song:
    song = await session.get(Song, song_id)
    if song is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Morceau introuvable")

    song.sections_status = update.status
    if update.status == "done":
        detected = [section.model_dump() for section in update.sections]
        # On ne remplace pas des sections posées ou retouchées à la main entre-temps.
        if not sections_are_manual(song):
            song.sections = detected
        song.sections_detected = detected
    await session.commit()
    return song


@router.post(
    "/songs/{song_id}/lyrics",
    response_model=SongOut,
    dependencies=[Depends(check_worker_token)],
)
async def update_song_lyrics(song_id: uuid.UUID, update: LyricsUpdate, session: SessionDep) -> Song:
    song = await session.get(Song, song_id)
    if song is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Morceau introuvable")

    song.lyrics_status = update.status
    if update.status == "done" and update.lyrics is not None:
        song.lyrics = update.lyrics.model_dump()
        # Nouveau calage : l'ancien réglage du décalage ne vaut plus.
        song.lyrics_offset = 0.0
    await session.commit()
    return song
