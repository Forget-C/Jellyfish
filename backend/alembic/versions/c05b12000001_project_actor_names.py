"""允许同一项目保存同名演员，保留租户内库演员的唯一性。"""
from alembic import op
import sqlalchemy as sa

revision = "c05b12000001"
down_revision = "c02e06000004"
branch_labels = None
depends_on = None


def _scope(expression, nullable):
    if op.get_bind().dialect.name == "sqlite":
        op.drop_index("uq_actors_scope_name", table_name="actors")
        op.drop_column("actors", "name_scope")
        op.add_column("actors", sa.Column("name_scope", sa.String(64),
                                         sa.Computed(expression, persisted=False), nullable=nullable))
        op.create_index("uq_actors_scope_name", "actors", ["tenant_id", "name_scope", "name"], unique=True)
        return
    # 一次 ALTER 完成键与唯一约束切换，竞争写入导致的冲突也会阻止整条变更。
    constraint = "NULL" if nullable else "NOT NULL"
    op.execute(f"""ALTER TABLE actors
        DROP INDEX uq_actors_scope_name,
        MODIFY name_scope VARCHAR(64) GENERATED ALWAYS AS ({expression}) VIRTUAL {constraint},
        ADD UNIQUE INDEX uq_actors_scope_name (tenant_id, name_scope, name)""")


def upgrade():
    _scope("CASE WHEN project_id IS NULL THEN '' END", True)


def downgrade():
    if op.get_bind().scalar(sa.text("""SELECT 1 FROM actors
            GROUP BY tenant_id, coalesce(project_id, ''), name HAVING count(*) > 1 LIMIT 1""")):
        raise RuntimeError("项目存在同名演员，请先核对并明确改名后再回退。")
    _scope("coalesce(project_id, '')", False)
