"""Remember abandoned draft identities to reject delayed initial saves."""
import sqlalchemy as sa
from alembic import op

revision = 'b8cc403ac014'
down_revision = 'f07a501ca18b'
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Store no draft content in the receipt."""
    op.create_table('storyboard_abandonments',
                    sa.Column('id', sa.String(64), primary_key=True),
                    sa.Column('chapter_id', sa.String(64), sa.ForeignKey('chapters.id', ondelete='CASCADE'), nullable=False))


def downgrade() -> None:
    """Remove abandonment receipts."""
    op.drop_table('storyboard_abandonments')
