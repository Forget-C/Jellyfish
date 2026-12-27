"""Keep the accepted execution ledger with its archived canvas turn."""

from alembic import op
import sqlalchemy as sa

revision = "c02e06000004"
down_revision = "c08023000001"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("canvas_assistant_turns", sa.Column("execution_progress", sa.JSON(), nullable=True))


def downgrade():
    op.drop_column("canvas_assistant_turns", "execution_progress")
