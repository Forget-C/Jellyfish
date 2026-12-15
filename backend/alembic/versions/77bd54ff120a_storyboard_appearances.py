"""Keep shared appearances within the draft story identity."""
import sqlalchemy as sa
from alembic import op

revision = '77bd54ff120a'
down_revision = 'aeaf169454d3'
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Existing members use the unnamed default appearance."""
    op.add_column('storyboard_drafts', sa.Column('appearances', sa.JSON()))


def downgrade() -> None:
    """Remove the shared appearance directory."""
    op.drop_column('storyboard_drafts', 'appearances')
