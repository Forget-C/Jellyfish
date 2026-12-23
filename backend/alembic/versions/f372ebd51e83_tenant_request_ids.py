"""请求号在同一租户内唯一，保留原回执、版本及内容摘要。"""

import sqlalchemy as sa
from alembic import op

revision = "f372ebd51e83"
down_revision = "c92b603d7121"
branch_labels = None
depends_on = None


def upgrade():
    db = op.get_bind()
    receipts = "chapter_save_receipts"
    actions = "directing_actions"
    keys = ["tenant_id", "request_id"]
    if db.dialect.name == "sqlite":
        # 原主键与唯一约束均未命名，反射时为 batch 模式指定可定位的名称。
        names = {"pk": "pk_%(table_name)s", "uq": "uq_%(table_name)s_%(column_0_name)s"}
        with op.batch_alter_table(receipts, naming_convention=names) as batch:
            batch.drop_constraint("pk_chapter_save_receipts", type_="primary")
            batch.add_column(sa.Column("id", sa.Integer, nullable=False))
            batch.create_primary_key("pk_chapter_save_receipts", ["id"])
            batch.create_unique_constraint("uq_chapter_save_request", keys)
        with op.batch_alter_table(actions, naming_convention=names) as batch:
            batch.drop_constraint("uq_directing_actions_request_id", type_="unique")
            batch.create_unique_constraint("uq_directing_request", keys)
        return

    # MySQL 更换主键与创建新约束在同一条 ALTER 中执行，避免无唯一约束的窗口。
    index, = (item["name"] for item in sa.inspect(db).get_unique_constraints(actions)
              if item["column_names"] == ["request_id"])
    quoted = db.dialect.identifier_preparer.quote(index)
    op.execute("""ALTER TABLE chapter_save_receipts
        MODIFY tenant_id VARCHAR(64) COLLATE utf8mb4_bin NULL,
        DROP PRIMARY KEY, ADD COLUMN id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
        ADD CONSTRAINT uq_chapter_save_request UNIQUE (tenant_id, request_id)""")
    op.execute(f"""ALTER TABLE directing_actions
        MODIFY tenant_id VARCHAR(64) COLLATE utf8mb4_bin NULL,
        DROP INDEX {quoted}, ADD CONSTRAINT uq_directing_request UNIQUE (tenant_id, request_id)""")


def downgrade():
    raise RuntimeError("Restore the matching pre-upgrade backup and application version.")
