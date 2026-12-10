"""Routes appelées uniquement par le worker.

Le worker ne touche jamais la base : il signale l'avancement ici, et c'est l'API qui écrit.
En production, ces routes ne doivent pas être exposées publiquement par le reverse proxy.
"""

import secrets
import uuid

from fastapi import APIRouter, Depends, Header, HTTPException, status

from app.bars import group_bars
from app.config import settings
from app.db import SessionDep
from app.models import Song, grid_is_manual
from app.schemas import SongOut, StatusUpdate, TempoUpdate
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
async def update_song_status(song_id: uuid.UUID, update: StatusUpdate, session: SessionDep) -> Song:
    song = await session.get(Song, song_id)
    if song is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Morceau introuvable")

    song.status = update.status
    song.error = update.error
    song.progress = update.progress if update.status == "processing" else None
    if update.status == "ready":
        song.stems = update.stems
    await session.commit()
    return song


@router.post(
    "/songs/{song_id}/tempo",
    response_model=SongOut,
    dependencies=[Depends(check_worker_token)],
)
async def update_song_tempo(song_id: uuid.UUID, update: TempoUpdate, session: SessionDep) -> Song:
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
            # Les sections posées sur un temps suivent la nouvelle grille.
            song.sections = follow_beats(song.sections, song.beats or [], update.beats)
            song.beats = update.beats
            song.downbeats = downbeats
        song.beats_detected = update.beats
        song.downbeats_detected = downbeats
        song.downbeat_hints = hints
    await session.commit()
    return song
