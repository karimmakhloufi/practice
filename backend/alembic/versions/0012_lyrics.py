"""Paroles du morceau

lyrics_status vaut « none » pour les morceaux existants : le lecteur lance la recherche à
l'ouverture du morceau.

Revision ID: 0012
Revises: 0011
Create Date: 2026-12-11
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0012"
down_revision: str | None = "0011"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("songs", sa.Column("lyrics", postgresql.JSONB(), nullable=True))
    op.add_column(
        "songs",
        sa.Column("lyrics_status", sa.String(20), nullable=False, server_default="none"),
    )
    op.add_column(
        "songs", sa.Column("lyrics_offset", sa.Float(), nullable=False, server_default="0")
    )


def downgrade() -> None:
    op.drop_column("songs", "lyrics_offset")
    op.drop_column("songs", "lyrics_status")
    op.drop_column("songs", "lyrics")
