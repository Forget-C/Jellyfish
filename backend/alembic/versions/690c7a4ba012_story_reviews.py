"""Record disputed facts and explicit creator decisions."""
import sqlalchemy as sa
from alembic import op

revision = '690c7a4ba012'
down_revision = 'b41bc5aea811'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        'story_reviews',
        sa.Column('project_id', sa.String(64), sa.ForeignKey('projects.id', ondelete='CASCADE'), primary_key=True),
        sa.Column('request_id', sa.String(36), primary_key=True),
        sa.Column('subject_id', sa.String(36), nullable=False),
        sa.Column('kind', sa.String(16), nullable=False),
        sa.Column('fact_id', sa.String(36), nullable=False),
        sa.Column('receipt', sa.JSON(), nullable=False),
        sa.Column('field', sa.String(64), nullable=False),
        sa.Column('sequence', sa.Integer(), nullable=False),
        sa.Column('blocked', sa.Boolean(), nullable=False),
        sa.Index('ix_story_review_subject', 'project_id', 'subject_id'),
        sa.Index('uq_story_review_sequence', 'project_id', 'fact_id', 'sequence', unique=True),
    )


def downgrade() -> None:
    op.drop_table('story_reviews')
