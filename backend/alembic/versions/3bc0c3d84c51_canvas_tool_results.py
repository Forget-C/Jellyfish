"""Retain bounded canvas tool results with their owning turns."""

from alembic import op
import sqlalchemy as sa

revision = '3bc0c3d84c51'
down_revision = '40906a104ea3'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('canvas_assistant_turns', sa.Column('tool_results', sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column('canvas_assistant_turns', 'tool_results')
