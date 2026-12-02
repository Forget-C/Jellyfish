"""Persist manually compacted laboratory chat context."""

from alembic import op
import sqlalchemy as sa


revision = 'c4e87a193b5d'
down_revision = 'b92a71e4c6df'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('experiment_sessions', sa.Column('compaction', sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column('experiment_sessions', 'compaction')
