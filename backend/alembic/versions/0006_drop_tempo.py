"""Retrait du tempo et de la grille des temps

Revision ID: 0006
Revises: 0005
Create Date: 2026-12-10
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0006"
down_revision: str | None = "0005"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

GRID_COLUMNS = ("beats", "beats_detected", "downbeats", "downbeats_detected")


def upgrade() -> None:
    for name in GRID_COLUMNS:
        op.drop_column("songs", name)
    op.drop_column("songs", "tempo_status")


def downgrade() -> None:
    op.add_column(
        "songs",
        sa.Column("tempo_status", sa.String(20), nullable=False, server_default="none"),
    )
    for name in GRID_COLUMNS:
        op.add_column("songs", sa.Column(name, postgresql.JSONB(), nullable=True))
