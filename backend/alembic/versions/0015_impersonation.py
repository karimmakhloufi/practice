"""Connexion de l'admin à la place d'un utilisateur : admin à l'origine de la session

Revision ID: 0015
Revises: 0014
Create Date: 2026-12-16
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0015"
down_revision: str | None = "0014"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "auth_sessions",
        sa.Column("impersonator_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE")),
    )


def downgrade() -> None:
    op.drop_column("auth_sessions", "impersonator_id")
