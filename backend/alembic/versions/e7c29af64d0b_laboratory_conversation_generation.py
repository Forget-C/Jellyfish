"""Separate laboratory conversation identity from the stable experiment session address."""

from alembic import op
import sqlalchemy as sa


revision = 'e7c29af64d0b'
down_revision = '1c83ea5279bd'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('experiment_sessions', sa.Column('conversation_generation', sa.Integer(),
                                                   nullable=False, server_default='0'))


def downgrade() -> None:
    op.drop_column('experiment_sessions', 'conversation_generation')
