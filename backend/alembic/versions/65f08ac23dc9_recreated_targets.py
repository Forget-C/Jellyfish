"""同号重建时隔离原任务、正式编辑基线与本机稿。"""
from alembic import op
import sqlalchemy as sa

revision = "65f08ac23dc9"
down_revision = "39ac051ea937"
branch_labels = None
depends_on = None


def upgrade():
    """旧实例保留空标识，兼容原基线及无版本暂存。"""
    if op.get_bind().dialect.name == "sqlite":
        # 与 MySQL 的自增行为一致，删除最后一条记录后历史链接也不能指向新内容。
        with op.batch_alter_table("chapter_history", recreate="always",
                                  table_kwargs={"sqlite_autoincrement": True}):
            pass
    for table in ("projects", "chapters"):
        op.add_column(table, sa.Column("draft_instance_id", sa.String(32)))
    op.add_column("tasks", sa.Column("target_removed", sa.Boolean(), nullable=False, server_default=sa.text("0")))


def downgrade():
    raise RuntimeError("Restore the matching pre-upgrade backup and application version.")
