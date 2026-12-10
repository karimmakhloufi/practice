"""Emplacements des fichiers audio sur le disque, partagés entre l'API et le worker."""

from pathlib import Path

from app.config import settings


def uploads_dir() -> Path:
    return settings.storage_dir / "uploads"


def upload_path(filename: str) -> Path:
    return uploads_dir() / filename


def stems_dir(song_id: str) -> Path:
    return settings.storage_dir / "stems" / song_id


def stem_path(song_id: str, stem: str) -> Path:
    return stems_dir(song_id) / f"{stem}.mp3"


def ensure_dirs() -> None:
    uploads_dir().mkdir(parents=True, exist_ok=True)
    (settings.storage_dir / "stems").mkdir(parents=True, exist_ok=True)
