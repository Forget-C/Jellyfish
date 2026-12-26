"""Keep independent and atomic chapter publication outcomes together."""
from alembic import op
import sqlalchemy as sa

revision = "a64b30000001"
down_revision = "a64b22000001"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "chapter_update_receipts",
        sa.Column("project_id", sa.String(64), sa.ForeignKey("projects.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("request_id", sa.String(36), primary_key=True),
        sa.Column("chapter_id", sa.String(64), nullable=False),
        sa.Column("initiator_user_id", sa.String(64), nullable=False),
        sa.Column("fingerprint", sa.String(64), nullable=False),
        sa.Column("result", sa.JSON(), nullable=False),
    )


def downgrade():
    op.drop_table("chapter_update_receipts")
