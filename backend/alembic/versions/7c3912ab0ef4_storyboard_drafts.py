"""Store each chapter storyboard division independently."""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.mysql import MEDIUMTEXT

revision = '7c3912ab0ef4'
down_revision = '54af873a1f02'
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Save progress before a target canvas exists."""
    op.create_table(
        'storyboard_drafts',
        sa.Column('id', sa.String(64), primary_key=True),
        sa.Column('chapter_id', sa.String(64), sa.ForeignKey('chapters.id', ondelete='CASCADE'), nullable=False),
        sa.Column('revision', sa.Integer(), nullable=False),
        sa.Column('stage', sa.String(32), nullable=False),
        sa.Column('name', sa.String(255), nullable=False),
        sa.Column('raw_text', sa.Text().with_variant(MEDIUMTEXT(), 'mysql'), nullable=False),
        sa.Column('scenes', sa.JSON(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index('ix_storyboard_drafts_chapter_id', 'storyboard_drafts', ['chapter_id'])


def downgrade() -> None:
    """Remove only the independent draft table."""
    op.drop_table('storyboard_drafts')
