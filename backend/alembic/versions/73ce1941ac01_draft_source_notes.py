"""Persist non-narrative notes within each draft."""
import sqlalchemy as sa
from alembic import op

revision = '73ce1941ac01'
down_revision = '941bcecd582a'
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Store draft non-narrative notes."""
    op.add_column('storyboard_drafts', sa.Column('source_notes', sa.JSON()))


def downgrade() -> None:
    """Remove draft non-narrative notes."""
    op.drop_column('storyboard_drafts', 'source_notes')
