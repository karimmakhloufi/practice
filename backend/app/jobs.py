"""Mise en file des analyses confiées au worker."""

from fastapi import Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Song


async def enqueue_separation(song: Song, request: Request, session: AsyncSession) -> None:
    """Met la séparation des pistes dans la file de tâches du worker."""
    previous = song.status
    song.status = "queued"
    song.error = None
    await session.commit()
    try:
        await request.app.state.arq.enqueue_job("separate_song", str(song.id), song.filename)
    except Exception:
        song.status = previous
        await session.commit()
        raise


async def enqueue_tempo(song: Song, request: Request, session: AsyncSession) -> None:
    """Met l'analyse du tempo dans la file de tâches du worker."""
    song.tempo_status = "queued"
    await session.commit()
    try:
        await request.app.state.arq.enqueue_job("analyze_tempo", str(song.id), song.filename)
    except Exception:
        song.tempo_status = "failed"
        await session.commit()
        raise


async def enqueue_sections(song: Song, request: Request, session: AsyncSession) -> None:
    """Met la détection des sections dans la file, sur la grille actuelle du morceau."""
    song.sections_status = "queued"
    await session.commit()
    try:
        await request.app.state.arq.enqueue_job(
            "analyze_sections", str(song.id), song.filename, song.beats, song.downbeats
        )
    except Exception:
        song.sections_status = "failed"
        await session.commit()
        raise


async def enqueue_lyrics(song: Song, request: Request, session: AsyncSession) -> None:
    """Met la recherche des paroles (sur internet) et leur calage sur le chant dans la file."""
    song.lyrics_status = "queued"
    await session.commit()
    try:
        await request.app.state.arq.enqueue_job(
            "analyze_lyrics", str(song.id), song.title, song.artist, song.duration_s
        )
    except Exception:
        song.lyrics_status = "failed"
        await session.commit()
        raise
