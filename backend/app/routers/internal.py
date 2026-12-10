"""Routes appelées uniquement par le worker.

Le worker ne touche jamais la base : il signale l'avancement ici, et c'est l'API qui écrit.
En production, ces routes ne doivent pas être exposées publiquement par le reverse proxy.
"""

import secrets
import uuid

from fastapi import APIRouter, Depends, Header, HTTPException, status

from app.config import settings
from app.db import SessionDep
from app.models import Song
from app.schemas import SongOut, StatusUpdate, TempoUpdate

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
    if update.status == "done":
        song.bpm_detected = update.bpm
        song.beat_offset = update.beat_offset
        # On ne remplace pas un tempo déjà réglé à la main.
        if song.bpm is None:
            song.bpm = update.bpm
    await session.commit()
    return song
