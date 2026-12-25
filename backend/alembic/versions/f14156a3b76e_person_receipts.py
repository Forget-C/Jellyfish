"""Keep person request identities after removal."""
from alembic import op
import sqlalchemy as sa

revision = "f14156a3b76e"
down_revision = "3ea8191c814b"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "person_receipts",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("request_id", sa.String(96), nullable=False),
        sa.UniqueConstraint("tenant_id", "request_id", name="uq_person_request"),
        sa.Column("fingerprint", sa.String(64), nullable=False),
        sa.Column("member_id", sa.Integer(), nullable=True),
    )


def downgrade():
    op.drop_table("person_receipts")
