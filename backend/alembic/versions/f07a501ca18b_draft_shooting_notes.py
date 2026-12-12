"""Persist shooting notes within each draft."""
import sqlalchemy as sa
from alembic import op

revision = 'f07a501ca18b'
down_revision = '73e2c05ba41f'
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Store draft shooting notes."""
    op.add_column('storyboard_drafts', sa.Column('shooting_notes', sa.JSON()))


def downgrade() -> None:
    """Remove draft shooting notes."""
    op.drop_column('storyboard_drafts', 'shooting_notes')
