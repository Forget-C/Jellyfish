"""Keep creator decisions independent from chapters and production assets."""
import sqlalchemy as sa
from alembic import op

revision = 'fe01837dc403'
down_revision = 'bcd41e23cc01'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        'story_decisions',
        sa.Column('project_id', sa.String(64), sa.ForeignKey('projects.id', ondelete='CASCADE'), primary_key=True),
        sa.Column('request_id', sa.String(36), primary_key=True),
        sa.Column('identity_id', sa.String(36), nullable=False),
        sa.Column('revision', sa.Integer(), nullable=False),
        sa.Column('receipt', sa.JSON(), nullable=False),
        sa.UniqueConstraint('project_id', 'identity_id', 'revision'),
    )


def downgrade() -> None:
    op.drop_table('story_decisions')
