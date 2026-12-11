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
    # Avancement de la séparation en cours (0 à 100), null hors séparation.
    progress: Mapped[int | None]

    # Grille des temps. tempo_status : none | queued | done | failed.
    # beats : position (s) de chaque temps, croissante. Le tempo peut varier au fil du morceau.
    # downbeats : index dans beats des temps forts (débuts de mesure), croissants. Ils tombent
    # tous les beats_per_bar temps, par sections : leur position peut changer en cours de morceau.
    # beats et downbeats sont réglables (grille calée à la main, tempo fixe…), les versions
    # *_detected sont celles de l'analyse.
    # downbeat_hints : index dans beats_detected des temps forts trouvés par l'analyse, regroupés
    # en mesures (downbeats_detected) selon beats_per_bar, la signature (4 pour 4/4, réglable).
    tempo_status: Mapped[str] = mapped_column(String(20), default="none", server_default="none")
    beats: Mapped[list[float] | None] = mapped_column(JSONB)
    beats_detected: Mapped[list[float] | None] = mapped_column(JSONB)
    downbeats: Mapped[list[int] | None] = mapped_column(JSONB)
    downbeats_detected: Mapped[list[int] | None] = mapped_column(JSONB)
    downbeat_hints: Mapped[list[int] | None] = mapped_column(JSONB)
    beats_per_bar: Mapped[int] = mapped_column(default=4, server_default="4")

    # Sections du morceau (intro, couplet 1…) : [{"name": str, "start": s}], par début croissant.
    # sections_detected : celles proposées par la détection ; sections_status comme tempo_status.
    sections: Mapped[list[dict]] = mapped_column(JSONB, default=list, server_default="[]")
    sections_detected: Mapped[list[dict] | None] = mapped_column(JSONB)
    sections_status: Mapped[str] = mapped_column(String(20), default="none", server_default="none")

    # Paroles trouvées sur internet (LRCLIB) et calées sur le chant : voir worker/lyrics.py pour
    # leur forme. lyrics_status : none | queued | done | not_found | failed. lyrics_offset :
    # décalage (s) réglé par l'utilisateur, ajouté aux temps des paroles.
    lyrics: Mapped[dict | None] = mapped_column(JSONB)
    lyrics_status: Mapped[str] = mapped_column(String(20), default="none", server_default="none")
    lyrics_offset: Mapped[float] = mapped_column(default=0.0, server_default="0")

    # Dernier réglage du mixer, par piste : {"guitar": {"enabled": bool, "solo": bool,
    # "volume": float}, …}. Repris à l'ouverture du morceau et pendant une setlist.
    mix: Mapped[dict] = mapped_column(JSONB, default=dict, server_default="{}")

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    # owner_id arrivera en semaine 5, avec les comptes utilisateurs (nouvelle migration Alembic).


class Setlist(Base):
    """Liste de morceaux à lire à la suite, dans l'ordre de song_ids (un morceau peut y revenir)."""

    __tablename__ = "setlists"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(100))
    song_ids: Mapped[list[str]] = mapped_column(JSONB, default=list, server_default="[]")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


def sections_are_manual(song: Song) -> bool:
    """Les sections ont été posées ou retouchées à la main (elles diffèrent de la détection)."""
    return bool(song.sections) and song.sections != song.sections_detected


def grid_is_manual(song: Song) -> bool:
    """La grille a été réglée à la main (elle diffère de la grille détectée)."""
    return song.beats is not None and (
        song.beats != song.beats_detected or song.downbeats != song.downbeats_detected
    )
