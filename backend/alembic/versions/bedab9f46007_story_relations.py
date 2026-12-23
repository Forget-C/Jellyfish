"""Keep kinship decisions independent from chapters and production assets."""
import sqlalchemy as sa
from alembic import op

revision = 'bedab9f46007'
down_revision = 'fe01837dc403'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        'story_relation_decisions',
        sa.Column('project_id', sa.String(64), sa.ForeignKey('projects.id', ondelete='CASCADE'), primary_key=True),
        sa.Column('request_id', sa.String(36), primary_key=True),
        sa.Column('relation_id', sa.String(36), nullable=False),
        sa.Column('source_id', sa.String(36), nullable=False),
        sa.Column('target_id', sa.String(36), nullable=False),
        sa.Index('ix_story_source', 'project_id', 'source_id'),
        sa.Index('ix_story_target', 'project_id', 'target_id'),
        sa.Column('revision', sa.Integer(), nullable=False),
        sa.Column('receipt', sa.JSON(), nullable=False),
        sa.UniqueConstraint('project_id', 'relation_id', 'revision'),
    )


def downgrade() -> None:
    op.drop_table('story_relation_decisions')
