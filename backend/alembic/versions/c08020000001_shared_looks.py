"""Shared looks belong to one shooting plan."""
from alembic import op
import sqlalchemy as sa

revision = "c08020000001"
down_revision = "c08013000001"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("shooting_plans", sa.Column("shared_looks", sa.JSON(), nullable=True))


def downgrade():
    op.drop_column("shooting_plans", "shared_looks")
