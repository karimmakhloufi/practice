import uuid
from datetime import datetime
from itertools import pairwise
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.bars import MAX_BEATS_PER_BAR, MIN_BEATS_PER_BAR
from app.constants import ORIGINAL_STEM, STEMS

SongStatus = Literal["uploaded", "queued", "processing", "ready", "failed"]
TempoStatus = Literal["none", "queued", "done", "failed"]
LyricsStatus = Literal["none", "queued", "done", "not_found", "failed"]

# Garde-fous sur ce qu'envoie le navigateur.
MAX_BEATS = 20_000
MAX_SECTIONS = 100
MAX_SETLIST_SONGS = 200


def _increasing(values: list[float] | list[int]) -> bool:
    return all(later > earlier for earlier, later in pairwise(values))


class Section(BaseModel):
    """Passage nommé du morceau (intro, couplet 1…), de son début au début de la suivante."""

    name: str = Field(min_length=1, max_length=60)
    start: float = Field(ge=0)


class StemMix(BaseModel):
    """Réglage d'une piste dans le mixer."""

    enabled: bool
    solo: bool = False
    volume: float = Field(default=1, ge=0, le=1.5)


class LyricsLine(BaseModel):
    start: float | None
    end: float | None
    text: str


class Lyrics(BaseModel):
    """Paroles d'un morceau. timing : synced (temps de ligne fiables), approximate (paroles
    brutes réparties sur le chant), none (pas de temps)."""

    source: str
    id: int
    timing: Literal["synced", "approximate", "none"]
    # Calées sur le chant de la piste vocale séparée.
    aligned: bool
    lines: list[LyricsLine]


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
    tempo_status: TempoStatus
    beats: list[float] | None
    beats_detected: list[float] | None
    downbeats: list[int] | None
    downbeats_detected: list[int] | None
    beats_per_bar: int
    sections: list[Section]
    sections_status: TempoStatus
    lyrics: Lyrics | None
    lyrics_status: LyricsStatus
    lyrics_offset: float
    mix: dict[str, StemMix]
    created_at: datetime


class SongUpdate(BaseModel):
    """Réglages de l'utilisateur, chacun facultatif.

    beats (avec downbeats) : grille réglée à la main ; à null, retour à la grille détectée.
    beats_per_bar : signature (temps par mesure), appliquée après la grille éventuelle.
    sections : liste complète des sections, qui remplace l'ancienne.
    lyrics_offset : décalage des paroles (s).
    mix : réglage du mixer, piste par piste (remplace l'ancien).
    """

    beats: list[float] | None = Field(default=None, min_length=2, max_length=MAX_BEATS)
    downbeats: list[int] | None = Field(default=None, max_length=MAX_BEATS)
    beats_per_bar: int | None = Field(default=None, ge=MIN_BEATS_PER_BAR, le=MAX_BEATS_PER_BAR)
    sections: list[Section] | None = Field(default=None, max_length=MAX_SECTIONS)
    lyrics_offset: float | None = Field(default=None, ge=-30, le=30)
    mix: dict[str, StemMix] | None = None

    @model_validator(mode="after")
    def _check(self) -> "SongUpdate":
        if self.mix is not None and any(
            name not in STEMS and name != ORIGINAL_STEM for name in self.mix
        ):
            raise ValueError("Piste inconnue dans le mix")
        if self.beats is None:
            return self
        if not _increasing(self.beats):
            raise ValueError("Les temps doivent être en ordre croissant")
        if self.downbeats is None:
            raise ValueError("Il faut aussi les temps forts (downbeats)")
        if not _increasing(self.downbeats) or any(
            not 0 <= i < len(self.beats) for i in self.downbeats
        ):
            raise ValueError("Les temps forts doivent être des index de temps, croissants")
        return self


class SetlistOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    song_ids: list[uuid.UUID]
    created_at: datetime


class SetlistCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)


class SetlistUpdate(BaseModel):
    """name : nouveau nom. song_ids : liste complète des morceaux, dans l'ordre de lecture."""

    name: str | None = Field(default=None, min_length=1, max_length=100)
    song_ids: list[uuid.UUID] | None = Field(default=None, max_length=MAX_SETLIST_SONGS)


UserRole = Literal["admin", "user"]
# Identifiant : lettres minuscules, chiffres, point, tiret, tiret bas (il est mis en minuscules).
USERNAME_PATTERN = r"^[a-z0-9._-]{2,40}$"


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    username: str
    role: UserRole
    created_at: datetime


class MeOut(UserOut):
    """Utilisateur connecté. impersonator : admin connecté à sa place, sinon None."""

    impersonator: str | None = None


class LoginIn(BaseModel):
    username: str = Field(max_length=40)
    password: str = Field(max_length=200)


class InvitationCreate(BaseModel):
    role: UserRole = "user"


class InvitationLink(BaseModel):
    """Lien à envoyer soi-même : seul l'admin le voit, une seule fois."""

    token: str
    kind: Literal["invite", "reset"]
    expires_at: datetime


class InvitationInfo(BaseModel):
    """Ce qu'affiche la page ouverte depuis le lien. username : compte à réinitialiser."""

    kind: Literal["invite", "reset"]
    username: str | None


class InvitationAccept(BaseModel):
    """username : obligatoire pour une invitation, ignoré pour une réinitialisation."""

    username: str | None = None
    password: str = Field(min_length=6, max_length=200)

    @model_validator(mode="after")
    def normalize_username(self) -> "InvitationAccept":
        if self.username is not None:
            self.username = self.username.strip().lower()
        return self


class StatusUpdate(BaseModel):
    """Envoyé par le worker à l'API pour signaler l'avancement d'une séparation."""

    status: Literal["processing", "ready", "failed"]
    stems: list[str] = []
    error: str | None = None
    # Avancement en %, envoyé pendant le traitement (status "processing").
    progress: int | None = Field(default=None, ge=0, le=100)


class SectionsUpdate(BaseModel):
    """Envoyé par le worker à l'API à la fin de la détection des sections."""

    status: Literal["done", "failed"]
    sections: list[Section] = Field(default=[], max_length=MAX_SECTIONS)


class LyricsUpdate(BaseModel):
    """Envoyé par le worker à l'API à la fin de la recherche des paroles."""

    status: Literal["done", "not_found", "failed"]
    lyrics: Lyrics | None = None


class TempoUpdate(BaseModel):
    """Envoyé par le worker à l'API à la fin de l'analyse du tempo."""

    status: Literal["done", "failed"]
    beats: list[float] | None = None
    # Index dans beats des temps forts trouvés, que l'API regroupe en mesures (app.bars).
    downbeat_hints: list[int] | None = None
