"""Adopted director statement and local decisions."""
from alembic import op
import sqlalchemy as sa

revision = "c08022000001"
down_revision = "c08015000001"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("shooting_plans", sa.Column("direction", sa.JSON(), nullable=True))


def downgrade():
    op.drop_column("shooting_plans", "direction")
