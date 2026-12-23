"""项目原名称范围不变，独立租户可有同名库资产。"""

from alembic import op
import sqlalchemy as sa

revision = "6fbac23d6aa9"
down_revision = "b782f5e40d39"
branch_labels = None
depends_on = None


def upgrade():
    for table in ("actors", "scenes", "props", "costumes"):
        name = f"uq_{table}_scope_name"
        if op.get_bind().dialect.name == "sqlite":
            # 重建时不能 INSERT 生成列，先移除再按原表达式恢复。
            with op.batch_alter_table(table) as batch:
                batch.drop_constraint(name, type_="unique")
                batch.drop_column("name_scope")
            op.add_column(table, sa.Column(
                "name_scope", sa.String(64), sa.Computed("coalesce(project_id, '')", persisted=False),
                nullable=False,
            ))
            op.create_index(name, table, ["tenant_id", "name_scope", "name"], unique=True)
        else:
            op.execute(f"""ALTER TABLE {table}
                MODIFY tenant_id VARCHAR(64) COLLATE utf8mb4_bin NULL,
                DROP INDEX {name}, ADD CONSTRAINT {name} UNIQUE (tenant_id, name_scope, name)""")


def downgrade():
    raise RuntimeError("Restore the matching pre-upgrade backup and application version.")
