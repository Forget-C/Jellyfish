"""Persist manually compacted context separately from canvas conversation history."""

from alembic import op
import sqlalchemy as sa


revision = 'b92a71e4c6df'
down_revision = '3bc0c3d84c51'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('canvas_assistant_sessions', sa.Column('compaction', sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column('canvas_assistant_sessions', 'compaction')
