"""Record successful plan delivery commands and their original results."""
from alembic import op
import sqlalchemy as sa

revision = "c09b59000001"
down_revision = "c09b02000001"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "plan_delivery_receipts",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("initiator_user_id", sa.String(64), nullable=False),
        sa.Column("request_id", sa.String(36), nullable=False),
        sa.Column("chapter_id", sa.String(64), sa.ForeignKey("chapters.id", ondelete="CASCADE"), nullable=False),
        sa.Column("fingerprint", sa.String(64), nullable=False),
        sa.Column("result", sa.JSON(), nullable=False),
        sa.UniqueConstraint("tenant_id", "request_id", name="uq_plan_delivery_request"),
    )


def downgrade():
    op.drop_table("plan_delivery_receipts")
