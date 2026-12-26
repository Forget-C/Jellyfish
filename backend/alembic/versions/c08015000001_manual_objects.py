"""Manual production objects belong to one shooting plan."""
from alembic import op
import sqlalchemy as sa

revision = "c08015000001"
down_revision = "c08007000001"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("shooting_plans", sa.Column("manual_objects", sa.JSON(), nullable=True))


def downgrade():
    op.drop_column("shooting_plans", "manual_objects")
