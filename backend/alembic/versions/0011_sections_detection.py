"""Détection des sections

sections_status vaut « none » pour les morceaux existants : le lecteur lance la détection à
l'ouverture d'un morceau qui n'a pas encore de sections.

Revision ID: 0011
Revises: 0010
Create Date: 2026-12-11
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0011"
down_revision: str | None = "0010"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "songs",
        sa.Column("sections_status", sa.String(20), nullable=False, server_default="none"),
    )
    op.add_column("songs", sa.Column("sections_detected", postgresql.JSONB(), nullable=True))


def downgrade() -> None:
    op.drop_column("songs", "sections_detected")
    op.drop_column("songs", "sections_status")
