"""Separate conversation identity from the stable canvas session binding."""

from alembic import op
import sqlalchemy as sa


revision = '1c83ea5279bd'
down_revision = 'c4e87a193b5d'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('canvas_assistant_sessions', sa.Column('conversation_generation', sa.Integer(),
                                                          nullable=False, server_default='0'))


def downgrade() -> None:
    op.drop_column('canvas_assistant_sessions', 'conversation_generation')
