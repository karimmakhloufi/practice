"""beat_offset devient la position du premier temps (et non plus un décalage modulo un temps)

Les morceaux déjà analysés repassent en « jamais analysé » : le lecteur relance leur analyse
à l'ouverture. Un tempo réglé à la main est conservé.

Revision ID: 0003
Revises: 0002
Create Date: 2026-12-10
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0003"
down_revision: str | None = "0002"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("UPDATE songs SET tempo_status = 'none' WHERE tempo_status = 'done'")


def downgrade() -> None:
    # Les anciennes valeurs restent utilisables : un premier temps est aussi un temps de la grille.
    pass
