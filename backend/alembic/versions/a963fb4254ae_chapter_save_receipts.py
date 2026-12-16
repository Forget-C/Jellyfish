"""Persist chapter save receipts."""
import sqlalchemy as sa
from alembic import op

revision = 'a963fb4254ae'
down_revision = '0a541a201acd'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table('chapter_save_receipts',
        sa.Column('request_id', sa.String(64), primary_key=True),
        sa.Column('chapter_id', sa.String(64), sa.ForeignKey('chapters.id', ondelete='CASCADE'), nullable=False),
        sa.Column('fingerprint', sa.String(64), nullable=False),
        sa.Column('result', sa.JSON(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False))


def downgrade() -> None:
    op.drop_table('chapter_save_receipts')
