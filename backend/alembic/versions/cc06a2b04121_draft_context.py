"""Keep adopted scene inputs with their own draft."""
import sqlalchemy as sa
from alembic import op

revision = 'cc06a2b04121'
down_revision = 'ce8b73ba05e1'
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Existing drafts have no explicitly adopted inputs."""
    op.add_column('storyboard_drafts', sa.Column('contexts', sa.JSON(), nullable=True))


def downgrade() -> None:
    """Remove draft input selections."""
    op.drop_column('storyboard_drafts', 'contexts')
