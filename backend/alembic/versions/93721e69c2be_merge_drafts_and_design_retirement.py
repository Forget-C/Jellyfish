"""Merge storyboard drafts and design retirement

Revision ID: 93721e69c2be
Revises: b8cc403ac014, c8a7d2264f23
Create Date: 2026-12-12 18:35:57.123893
"""

from collections.abc import Sequence

# revision identifiers, used by Alembic.
revision: str = '93721e69c2be'
down_revision: str | Sequence[str] | None = ('b8cc403ac014', 'c8a7d2264f23')
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Apply this revision's schema and data changes."""
    pass


def downgrade() -> None:
    """Revert this revision where the operation is safely reversible."""
    pass
