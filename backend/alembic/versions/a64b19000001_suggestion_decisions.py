"""Keep chapter suggestion decisions separate from published story facts."""
from alembic import op
import sqlalchemy as sa

revision = "a64b19000001"
down_revision = "f14156a3b76e"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "suggestion_decisions",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("project_id", sa.String(64), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("scope", sa.String(64), nullable=False),
        sa.Column("basis", sa.String(64), nullable=False),
        sa.Column("action", sa.String(16), nullable=False),
        sa.Column("reason", sa.String(255), nullable=False),
    )
    op.create_index("ix_suggestion_scope", "suggestion_decisions", ["project_id", "scope", "id"])


def downgrade():
    op.drop_table("suggestion_decisions")
