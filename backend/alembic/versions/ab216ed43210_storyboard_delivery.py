"""Persist the approved first save until a worker delivers the storyboard."""

import sqlalchemy as sa
from alembic import op

revision = 'ab216ed43210'
down_revision = '089ab1c2d3e4'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('storyboard_drafts', sa.Column('delivery_request', sa.JSON(), nullable=True))
    op.create_index('ix_storyboard_drafts_stage', 'storyboard_drafts', ['stage'])


def downgrade() -> None:
    op.drop_index('ix_storyboard_drafts_stage', table_name='storyboard_drafts')
    op.drop_column('storyboard_drafts', 'delivery_request')
