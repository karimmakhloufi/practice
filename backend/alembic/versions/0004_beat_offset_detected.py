"""Premier temps détecté, gardé à part du premier temps réglé à la main

Revision ID: 0004
Revises: 0003
Create Date: 2026-12-10
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0004"
down_revision: str | None = "0003"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("songs", sa.Column("beat_offset_detected", sa.Float(), nullable=True))
    # Jusqu'ici, beat_offset ne pouvait venir que de la détection.
    op.execute("UPDATE songs SET beat_offset_detected = beat_offset")


def downgrade() -> None:
    op.drop_column("songs", "beat_offset_detected")
