import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

SongStatus = Literal["uploaded", "queued", "processing", "ready", "failed"]


class SongOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    title: str
    artist: str | None
    duration_s: float | None
    status: SongStatus
    stems: list[str]
    error: str | None
    progress: int | None
    created_at: datetime


class StatusUpdate(BaseModel):
    """Envoyé par le worker à l'API pour signaler l'avancement d'une séparation."""

    status: Literal["processing", "ready", "failed"]
    stems: list[str] = []
    error: str | None = None
    # Avancement en %, envoyé pendant le traitement (status "processing").
    progress: int | None = Field(default=None, ge=0, le=100)
