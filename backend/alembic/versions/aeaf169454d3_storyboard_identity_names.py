"""Store story names independently from scene object names."""
import sqlalchemy as sa
from alembic import op

revision = 'aeaf169454d3'
down_revision = '5e3d914cf3ba'
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Leave existing drafts unnamed until an explicit decision."""
    op.add_column('storyboard_drafts', sa.Column('story_names', sa.JSON()))


def downgrade() -> None:
    """Keep all local names and adopted objects."""
    op.drop_column('storyboard_drafts', 'story_names')
