"""Grille des temps : liste des temps au lieu d'un tempo fixe

Le tempo d'un morceau joué sans clic varie : on garde la position de chaque temps, et les index
des temps forts (leur position dans la suite des temps peut changer en cours de morceau). Les anciennes grilles (tempo + premier temps) sont abandonnées et les
morceaux analysés repassent en « jamais analysé » : le lecteur relance leur analyse à l'ouverture.

Revision ID: 0005
Revises: 0004
Create Date: 2026-12-10
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0005"
down_revision: str | None = "0004"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

NEW_COLUMNS = ("beats", "beats_detected", "downbeats", "downbeats_detected")
OLD_COLUMNS = ("bpm", "bpm_detected", "beat_offset", "beat_offset_detected")


def upgrade() -> None:
    for name in NEW_COLUMNS:
        op.add_column("songs", sa.Column(name, postgresql.JSONB(), nullable=True))
    for name in OLD_COLUMNS:
        op.drop_column("songs", name)
    op.execute("UPDATE songs SET tempo_status = 'none' WHERE tempo_status IN ('done', 'failed')")


def downgrade() -> None:
    for name in OLD_COLUMNS:
        op.add_column("songs", sa.Column(name, sa.Float(), nullable=True))
    for name in NEW_COLUMNS:
        op.drop_column("songs", name)
    op.execute("UPDATE songs SET tempo_status = 'none' WHERE tempo_status IN ('done', 'failed')")
