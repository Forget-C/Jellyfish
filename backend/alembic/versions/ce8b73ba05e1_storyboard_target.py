"""Associate the draft with its target canvas and current scene tasks."""
import sqlalchemy as sa
from alembic import op

revision = 'ce8b73ba05e1'
down_revision = '7c3912ab0ef4'
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Only accepted generation requests have a target."""
    op.add_column('storyboard_drafts', sa.Column('canvas_id', sa.String(64), nullable=True))
    op.add_column('storyboard_drafts', sa.Column('task_ids', sa.JSON(), nullable=True))


def downgrade() -> None:
    """Remove task associations."""
    op.drop_column('storyboard_drafts', 'task_ids')
    op.drop_column('storyboard_drafts', 'canvas_id')
