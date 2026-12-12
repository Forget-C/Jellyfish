"""Track one editing window per storyboard draft."""
import sqlalchemy as sa
from alembic import op

revision = '468e2ca9afe3'
down_revision = 'd8cf73ea15e9'
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Keep the editing generation separate from the content revision."""
    op.add_column('storyboard_drafts', sa.Column('editor_window', sa.String(32)))
    op.add_column('storyboard_drafts', sa.Column('editor_epoch', sa.Integer(), nullable=False, server_default='0'))


def downgrade() -> None:
    """Remove window coordination state."""
    op.drop_column('storyboard_drafts', 'editor_epoch')
    op.drop_column('storyboard_drafts', 'editor_window')
