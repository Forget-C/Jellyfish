"""Keep interactive storyboard checkpoints private to the task."""

from alembic import op
import sqlalchemy as sa

revision = '40906a104ea3'
down_revision = 'd14fca0538c2'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('tasks', sa.Column('storyboard_interaction', sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column('tasks', 'storyboard_interaction')
