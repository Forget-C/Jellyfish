"""Keep effective chapter judgments with each independent plan."""
import sqlalchemy as sa
from alembic import op

revision = 'bcd41e23cc01'
down_revision = 'a963fb4254ae'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('storyboard_drafts', sa.Column('adopted_understanding', sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column('storyboard_drafts', 'adopted_understanding')
