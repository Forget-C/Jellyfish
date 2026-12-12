"""Keep chapter drafts ordered by user actions independently of background progress."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.mysql import DATETIME

revision = 'd8cf73ea15e9'
down_revision = 'ca03442c7111'
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Record subsecond actions even for multiple consecutive drafts."""
    now = 'CURRENT_TIMESTAMP(6)' if op.get_context().dialect.name == 'mysql' else 'CURRENT_TIMESTAMP'
    op.add_column('storyboard_drafts', sa.Column(
        'last_action_at', sa.DateTime().with_variant(DATETIME(fsp=6), 'mysql'),
        nullable=False, server_default=sa.text(now),
    ))


def downgrade() -> None:
    """Fall back to the existing general update timestamp."""
    op.drop_column('storyboard_drafts', 'last_action_at')
