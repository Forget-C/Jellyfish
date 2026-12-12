"""Preserve the initial video choice when confirming a storyboard division."""

import sqlalchemy as sa
from alembic import op

revision = '089ab1c2d3e4'
down_revision = ('b8cc403ac014', 'c8a7d2264f23')
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Existing drafts remain untouched."""
    op.add_column('storyboard_drafts', sa.Column('initial_video_model', sa.JSON(), nullable=True))


def downgrade() -> None:
    """Keep the model selected for each existing scene."""
    op.drop_column('storyboard_drafts', 'initial_video_model')
