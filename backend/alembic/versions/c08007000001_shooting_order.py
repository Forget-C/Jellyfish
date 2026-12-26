"""Ordered selection of adopted script scenes."""
from alembic import op
import sqlalchemy as sa

revision = "c08007000001"
down_revision = "c08004000001"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("shooting_plans", sa.Column("shooting_order", sa.JSON(), nullable=True))


def downgrade():
    op.drop_column("shooting_plans", "shooting_order")
