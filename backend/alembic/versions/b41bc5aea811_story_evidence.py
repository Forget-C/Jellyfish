"""Keep supplementary evidence groups separate from original decisions."""
import sqlalchemy as sa
from alembic import op

revision = 'b41bc5aea811'
down_revision = 'bedab9f46007'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        'story_evidence',
        sa.Column('project_id', sa.String(64), sa.ForeignKey('projects.id', ondelete='CASCADE'), primary_key=True),
        sa.Column('request_id', sa.String(36), primary_key=True),
        sa.Column('subject_id', sa.String(36), nullable=False),
        sa.Column('kind', sa.String(16), nullable=False),
        sa.Column('fact_id', sa.String(36), nullable=False),
        sa.Column('receipt', sa.JSON(), nullable=False),
        sa.Index('ix_story_evidence_fact', 'project_id', 'fact_id'),
    )


def downgrade() -> None:
    op.drop_table('story_evidence')
