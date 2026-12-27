"""Independent editing lease for each shooting plan."""
from alembic import op
import sqlalchemy as sa

revision = "c08013000001"
down_revision = "c08018000001"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("shooting_plans", sa.Column("editor", sa.JSON(), nullable=True))


def downgrade():
    op.drop_column("shooting_plans", "editor")
