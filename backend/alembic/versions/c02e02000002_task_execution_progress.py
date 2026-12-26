"""Keep versioned execution progress separate from task presentation and results."""

from alembic import op
import sqlalchemy as sa

revision = "c02e02000002"
down_revision = "c05a04070001"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("tasks", sa.Column("execution_progress", sa.JSON(), nullable=True))


def downgrade():
    op.drop_column("tasks", "execution_progress")
