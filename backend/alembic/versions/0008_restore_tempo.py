"""Retour du tempo et de la grille des temps

Inverse de 0006. Les morceaux repartent « jamais analysés » : le lecteur relance leur analyse
à l'ouverture.

Revision ID: 0008
Revises: 0007
Create Date: 2026-12-10
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0008"
down_revision: str | None = "0007"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

GRID_COLUMNS = ("beats", "beats_detected", "downbeats", "downbeats_detected")


def upgrade() -> None:
    op.add_column(
        "songs",
        sa.Column("tempo_status", sa.String(20), nullable=False, server_default="none"),
    )
    for name in GRID_COLUMNS:
        op.add_column("songs", sa.Column(name, postgresql.JSONB(), nullable=True))


def downgrade() -> None:
    for name in GRID_COLUMNS:
        op.drop_column("songs", name)
    op.drop_column("songs", "tempo_status")
