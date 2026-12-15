"""Pin source explanations to the draft without retroactively adopting chapter changes."""
import sqlalchemy as sa
from alembic import op

revision = '7e07a0614d23'
down_revision = '941bcecd582a'
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Historical drafts have no confirmed snapshot and keep their task evidence."""
    op.add_column('storyboard_drafts', sa.Column('source_explanations', sa.JSON()))


def downgrade() -> None:
    """Remove the draft snapshot only."""
    op.drop_column('storyboard_drafts', 'source_explanations')
