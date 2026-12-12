"""Merge storyboard delivery and canvas layout

Revision ID: f8508b71ab05
Revises: ab216ed43210, b8609b703fee
Create Date: 2026-12-12 21:36:31.689811
"""

from collections.abc import Sequence

# revision identifiers, used by Alembic.
revision: str = 'f8508b71ab05'
down_revision: str | Sequence[str] | None = ('ab216ed43210', 'b8609b703fee')
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Apply this revision's schema and data changes."""
    pass


def downgrade() -> None:
    """Revert this revision where the operation is safely reversible."""
    pass
