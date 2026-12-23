"""Keep project change receipts separate from undo material."""
import sqlalchemy as sa
from alembic import op

revision = 'ea8a7c8ad015'
down_revision = 'b2038096a013'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        'story_changes',
        sa.Column('sequence', sa.Integer(), primary_key=True),
        sa.Column('project_id', sa.String(64), sa.ForeignKey('projects.id', ondelete='CASCADE'), nullable=False),
        sa.Column('request_id', sa.String(36), nullable=False),
        sa.Column('operation', sa.String(32), nullable=False),
        sa.Column('fingerprint', sa.String(64), nullable=False),
        sa.Column('receipt', sa.JSON(), nullable=False),
        sa.Column('restore', sa.JSON()),
        sa.UniqueConstraint('project_id', 'request_id'),
    )


def downgrade() -> None:
    op.drop_table('story_changes')
