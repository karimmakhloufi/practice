"""Signature (temps par mesure) et temps forts trouvés par l'analyse

beats_per_bar vaut 4 (4/4) par défaut. downbeat_hints reste vide pour les morceaux déjà
analysés : changer leur signature relance leur analyse.

Revision ID: 0009
Revises: 0008
Create Date: 2026-12-10
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0009"
down_revision: str | None = "0008"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "songs",
        sa.Column("beats_per_bar", sa.Integer(), nullable=False, server_default="4"),
    )
    op.add_column("songs", sa.Column("downbeat_hints", postgresql.JSONB(), nullable=True))


def downgrade() -> None:
    op.drop_column("songs", "downbeat_hints")
    op.drop_column("songs", "beats_per_bar")
