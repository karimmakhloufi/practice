import uuid
from datetime import datetime

from sqlalchemy import DateTime, String, Text, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base

# Statuts possibles d'un morceau :
#   uploaded   -> fichier importé, pas encore séparé
#   queued     -> séparation demandée, en attente dans la file
#   processing -> le worker est en train de séparer les pistes
#   ready      -> pistes disponibles
#   failed     -> la séparation a échoué (voir `error`)
SONG_STATUSES = ("uploaded", "queued", "processing", "ready", "failed")


class Song(Base):
    __tablename__ = "songs"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    title: Mapped[str] = mapped_column(String(300))
    artist: Mapped[str | None] = mapped_column(String(300))
    duration_s: Mapped[float | None]

    # Empreinte du fichier : évite de stocker et de séparer deux fois le même morceau.
    sha256: Mapped[str] = mapped_column(String(64), unique=True)
    filename: Mapped[str] = mapped_column(String(100))

    status: Mapped[str] = mapped_column(String(20), default="uploaded")
    stems: Mapped[list[str]] = mapped_column(JSONB, default=list)
    error: Mapped[str | None] = mapped_column(Text)

    # Tempo. tempo_status : none | queued | done | failed.
    # bpm est le tempo utilisé (réglable par l'utilisateur), bpm_detected celui de l'analyse.
    # Les temps tombent à beat_offset + k × 60 / bpm.
    tempo_status: Mapped[str] = mapped_column(String(20), default="none", server_default="none")
    bpm: Mapped[float | None]
    bpm_detected: Mapped[float | None]
    beat_offset: Mapped[float | None]

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    # owner_id arrivera en semaine 5, avec les comptes utilisateurs (nouvelle migration Alembic).
