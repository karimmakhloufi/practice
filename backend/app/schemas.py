import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

SongStatus = Literal["uploaded", "queued", "processing", "ready", "failed"]
TempoStatus = Literal["none", "queued", "done", "failed"]

MIN_BPM = 30
MAX_BPM = 300


class SongOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    title: str
    artist: str | None
    duration_s: float | None
    status: SongStatus
    stems: list[str]
    error: str | None
    tempo_status: TempoStatus
    bpm: float | None
    bpm_detected: float | None
    beat_offset: float | None
    created_at: datetime


class SongUpdate(BaseModel):
    """Modification par l'utilisateur. bpm à null : retour au tempo détecté."""

    bpm: float | None = Field(default=None, ge=MIN_BPM, le=MAX_BPM)


class StatusUpdate(BaseModel):
    """Envoyé par le worker à l'API pour signaler l'avancement d'une séparation."""

    status: Literal["processing", "ready", "failed"]
    stems: list[str] = []
    error: str | None = None


class TempoUpdate(BaseModel):
    """Envoyé par le worker à l'API à la fin de l'analyse du tempo."""

    status: Literal["done", "failed"]
    bpm: float | None = None
    beat_offset: float | None = None
