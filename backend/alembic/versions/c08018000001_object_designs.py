"""Object designs belong to one shooting plan."""
from alembic import op
import sqlalchemy as sa

revision = "c08018000001"
down_revision = "c08016000001"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("shooting_plans", sa.Column("object_designs", sa.JSON(), nullable=True))


def downgrade():
    op.drop_column("shooting_plans", "object_designs")
