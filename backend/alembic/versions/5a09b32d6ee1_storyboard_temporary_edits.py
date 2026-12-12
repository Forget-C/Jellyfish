"""Persist in-progress author inputs apart from submitted storyboard data."""
import sqlalchemy as sa
from alembic import op

revision = '5a09b32d6ee1'
down_revision = '468e2ca9afe3'
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Store temporary edits and their candidate identities."""
    op.add_column('storyboard_drafts', sa.Column('temporary_edits', sa.JSON()))


def downgrade() -> None:
    """Remove temporary editor state."""
    op.drop_column('storyboard_drafts', 'temporary_edits')
