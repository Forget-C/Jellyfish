"""Keep pending candidate edits apart from approved scene inputs."""
import sqlalchemy as sa
from alembic import op

revision = '2f5ea498fc22'
down_revision = 'f8508b71ab05'
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Store draft candidate edits."""
    op.add_column('storyboard_drafts', sa.Column('candidate_edits', sa.JSON()))


def downgrade() -> None:
    """Remove pending candidate edits."""
    op.drop_column('storyboard_drafts', 'candidate_edits')
