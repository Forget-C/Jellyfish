"""Preserve the first successful delivery with the adopted plan."""

from alembic import op
import sqlalchemy as sa

revision = "c09b02000001"
down_revision = "c02e06000004"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("shooting_plans", sa.Column("delivery_snapshot", sa.JSON(), nullable=True))


def downgrade():
    op.drop_column("shooting_plans", "delivery_snapshot")
