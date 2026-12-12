"""Persist waiting scenes and receipts for authorization-only submissions."""
import sqlalchemy as sa
from alembic import op

revision = '73e2c05ba41f'
down_revision = '5a09b32d6ee1'
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Waiting scenes have no worker tasks until their prerequisites are verified."""
    op.add_column('storyboard_drafts', sa.Column('waiting_authorizations', sa.JSON()))
    op.add_column('storyboard_drafts', sa.Column('authorization_receipts', sa.JSON()))


def downgrade() -> None:
    """Remove pending authorizations and their replay receipts."""
    op.drop_column('storyboard_drafts', 'authorization_receipts')
    op.drop_column('storyboard_drafts', 'waiting_authorizations')
