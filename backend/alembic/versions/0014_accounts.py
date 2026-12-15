"""Comptes utilisateurs : users, invitations, sessions, propriétaire des morceaux et setlists

Revision ID: 0014
Revises: 0013
Create Date: 2026-12-15
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0014"
down_revision: str | None = "0013"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _created_at() -> sa.Column:
    return sa.Column(
        "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
    )


def upgrade() -> None:
    op.create_table(
        "users",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("username", sa.String(40), nullable=False, unique=True),
        sa.Column("password_hash", sa.String(200), nullable=False),
        sa.Column("role", sa.String(10), nullable=False),
        _created_at(),
    )
    op.create_table(
        "invitations",
        sa.Column("token_hash", sa.String(64), primary_key=True),
        sa.Column("kind", sa.String(10), nullable=False),
        sa.Column("role", sa.String(10), nullable=False),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE")),
        sa.Column("created_by", sa.Uuid(), sa.ForeignKey("users.id", ondelete="SET NULL")),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("used_at", sa.DateTime(timezone=True)),
        _created_at(),
    )
    op.create_table(
        "auth_sessions",
        sa.Column("token_hash", sa.String(64), primary_key=True),
        sa.Column(
            "user_id",
            sa.Uuid(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
            index=True,
        ),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        _created_at(),
    )

    # Les morceaux et setlists existants restent sans propriétaire : la commande create-admin
    # les rattache au premier compte admin.
    for table in ("songs", "setlists"):
        op.add_column(
            table,
            sa.Column("owner_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE")),
        )
        op.create_index(f"ix_{table}_owner_id", table, ["owner_id"])

    # Un même fichier peut maintenant figurer une fois dans chaque bibliothèque.
    op.drop_constraint("songs_sha256_key", "songs", type_="unique")
    op.create_unique_constraint("songs_owner_id_sha256_key", "songs", ["owner_id", "sha256"])


def downgrade() -> None:
    op.drop_constraint("songs_owner_id_sha256_key", "songs", type_="unique")
    op.create_unique_constraint("songs_sha256_key", "songs", ["sha256"])
    for table in ("songs", "setlists"):
        op.drop_index(f"ix_{table}_owner_id", table)
        op.drop_column(table, "owner_id")
    op.drop_table("auth_sessions")
    op.drop_table("invitations")
    op.drop_table("users")
