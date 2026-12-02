"""Store replayable public task events."""

import sqlalchemy as sa
from alembic import op

revision = 'e70274ff551b'
down_revision = '40906a104ea3'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('tasks', sa.Column('event_cursor', sa.Integer(), server_default='0', nullable=False))
    op.create_table(
        'task_events',
        sa.Column('task_id', sa.String(64), nullable=False),
        sa.Column('cursor', sa.Integer(), nullable=False),
        sa.Column('type', sa.String(64), nullable=False),
        sa.Column('payload', sa.JSON(), nullable=False),
        sa.ForeignKeyConstraint(['task_id'], ['tasks.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('task_id', 'cursor'),
    )


def downgrade() -> None:
    op.drop_table('task_events')
    op.drop_column('tasks', 'event_cursor')
