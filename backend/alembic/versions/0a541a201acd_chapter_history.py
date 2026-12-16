"""Archive official chapter saves without backfilling existing chapters."""
import sqlalchemy as sa
from alembic import op

revision = '0a541a201acd'
down_revision = '9b66f2a3c410'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('chapters', sa.Column('understanding', sa.JSON()))
    op.add_column('chapters', sa.Column('manual_decisions', sa.JSON()))
    op.create_table('chapter_history',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('chapter_id', sa.String(64), sa.ForeignKey('chapters.id', ondelete='CASCADE'), nullable=False),
        sa.Column('content', sa.JSON(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False))
    op.create_index('ix_chapter_history_chapter_id', 'chapter_history', ['chapter_id'])


def downgrade() -> None:
    op.drop_table('chapter_history')
    op.drop_column('chapters', 'manual_decisions')
    op.drop_column('chapters', 'understanding')
