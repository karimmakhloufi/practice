"""Tempo des morceaux (BPM détecté et réglé, position des temps)

Revision ID: 0002
Revises: 0001
Create Date: 2026-12-10
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0002"
down_revision: str | None = "0001"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "songs",
        sa.Column("tempo_status", sa.String(20), nullable=False, server_default="none"),
    )
    op.add_column("songs", sa.Column("bpm", sa.Float(), nullable=True))
    op.add_column("songs", sa.Column("bpm_detected", sa.Float(), nullable=True))
    op.add_column("songs", sa.Column("beat_offset", sa.Float(), nullable=True))


def downgrade() -> None:
    op.drop_column("songs", "beat_offset")
    op.drop_column("songs", "bpm_detected")
    op.drop_column("songs", "bpm")
    op.drop_column("songs", "tempo_status")
