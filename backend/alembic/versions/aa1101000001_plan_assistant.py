"""按真实方案恢复画布助手对话。"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.mysql import MEDIUMTEXT

revision = "aa1101000001"
down_revision = "c09b62000001"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "plan_assistant_turns",
        sa.Column("chapter_id", sa.String(64), nullable=False),
        sa.Column("plan_id", sa.String(36), nullable=False),
        sa.Column("sequence", sa.Integer(), nullable=False),
        sa.Column("request_id", sa.String(36), nullable=False),
        sa.Column("pending_request", sa.JSON(), nullable=False),
        sa.Column("pending_token", sa.String(32), nullable=False),
        sa.Column("initiator", sa.String(64), nullable=False),
        sa.Column("model_id", sa.String(64), nullable=False),
        sa.Column("label", sa.Text(), nullable=False),
        sa.Column("reply", sa.Text().with_variant(MEDIUMTEXT(), "mysql")),
        sa.Column("skills", sa.JSON()),
        sa.Column("pending_until", sa.DateTime()),
        sa.PrimaryKeyConstraint("chapter_id", "plan_id", "sequence", "initiator"),
        sa.ForeignKeyConstraint(["chapter_id", "plan_id"], ["shooting_plans.chapter_id", "shooting_plans.id"],
                                ondelete="CASCADE"),
        sa.UniqueConstraint("chapter_id", "plan_id", "initiator", "request_id", name="uq_plan_assistant_request"),
    )


def downgrade():
    op.drop_table("plan_assistant_turns")
