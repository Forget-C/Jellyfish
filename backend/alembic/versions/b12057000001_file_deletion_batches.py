"""保存文件删除清单与逐件受理回执。"""

from alembic import op
import sqlalchemy as sa

revision = "b12057000001"
down_revision = "b12034000001"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "file_deletion_batches",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("batch_id", sa.String(36), nullable=False),
        sa.Column("initiator_user_id", sa.String(64), nullable=False),
        sa.Column("project_id", sa.String(64)),
        sa.Column("revisions", sa.JSON(), nullable=False),
        sa.Column("results", sa.JSON(), nullable=False),
        sa.UniqueConstraint("tenant_id", "batch_id", name="uq_file_deletion_batch"),
    )


def downgrade():
    op.drop_table("file_deletion_batches")
