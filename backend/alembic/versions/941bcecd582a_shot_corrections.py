"""Keep per-shot appearance choices outside accepted task snapshots."""
import sqlalchemy as sa
from alembic import op

revision = '941bcecd582a'
down_revision = '77bd54ff120a'
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Existing shots keep their generated participants."""
    op.add_column('storyboard_drafts', sa.Column('shot_corrections', sa.JSON()))


def downgrade() -> None:
    """Drop draft corrections without altering accepted task snapshots."""
    op.drop_column('storyboard_drafts', 'shot_corrections')
