"""保留未完成文件删除的存储失败标记。"""

from alembic import op
import sqlalchemy as sa

revision = "b12034000001"
down_revision = "aa1101000001"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("files", sa.Column("delete_storage_failed", sa.Boolean(), nullable=False, server_default=sa.false()))


def downgrade():
    op.drop_column("files", "delete_storage_failed")
