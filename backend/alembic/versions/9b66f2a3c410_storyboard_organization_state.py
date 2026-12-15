"""Remember the latest reversible object organization independent of task reports."""
import sqlalchemy as sa
from alembic import op

revision = '9b66f2a3c410'
down_revision = '7e07a0614d23'
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Existing drafts have no undo operation."""
    op.add_column('storyboard_drafts', sa.Column('organization_state', sa.JSON()))


def downgrade() -> None:
    """Remove draft-specific organization history."""
    op.drop_column('storyboard_drafts', 'organization_state')
