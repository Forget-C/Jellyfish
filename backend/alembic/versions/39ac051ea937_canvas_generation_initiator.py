"""保存首次明确数量授权的主体，包括未生成审批版本的待确认事项。"""
from alembic import op
import sqlalchemy as sa

revision = "39ac051ea937"
down_revision = "29bd11ccc4df"
branch_labels = None
depends_on = None


def upgrade():
    """仅承接旧单用户画布的原始授权，不改动输入、预算和决定。"""
    op.add_column("canvas_assistant_generations", sa.Column("initiator_user_id", sa.String(64)))
    exact = "BINARY tenant_id" if op.get_bind().dialect.name == "mysql" else "tenant_id"
    op.execute(f"""UPDATE canvas_assistant_generations SET initiator_user_id = 'admin'
                   WHERE canvas_id IN (SELECT id FROM generation_canvases WHERE {exact} = 'default')""")


def downgrade():
    raise RuntimeError("Restore the matching pre-upgrade backup and application version.")
