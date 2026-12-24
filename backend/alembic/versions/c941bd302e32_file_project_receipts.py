"""Persist file project confirmations independently of the mutable relationship."""

from alembic import op
import sqlalchemy as sa

revision = "c941bd302e32"
down_revision = "69ad3f92bc11"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "file_project_receipts",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("request_id", sa.String(64), nullable=False),
        sa.Column("initiator_user_id", sa.String(64), nullable=False),
        sa.Column("file_id", sa.String(64), nullable=False),
        sa.Column("project_id", sa.String(64), nullable=False),
        sa.Column("action", sa.String(64), nullable=False),
        sa.Column("changed", sa.Boolean(), nullable=False),
        sa.UniqueConstraint("tenant_id", "request_id", name="uq_file_project_request"),
    )


def downgrade():
    op.drop_table("file_project_receipts")
