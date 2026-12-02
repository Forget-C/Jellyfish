"""merge chat lifecycle and task protocol

Revision ID: 4d2bd722ece0
Revises: e7c29af64d0b, d3c8a2d4f90e
Create Date: 2026-12-02 21:58:12.052133
"""

from collections.abc import Sequence

# revision identifiers, used by Alembic.
revision: str = '4d2bd722ece0'
down_revision: str | Sequence[str] | None = ('e7c29af64d0b', 'd3c8a2d4f90e')
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Apply this revision's schema and data changes."""
    pass


def downgrade() -> None:
    """Revert this revision where the operation is safely reversible."""
    pass
