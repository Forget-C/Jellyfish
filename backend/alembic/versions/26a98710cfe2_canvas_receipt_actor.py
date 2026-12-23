"""画布回执在请求摘要之外保留原主体。"""
from alembic import op
import sqlalchemy as sa

revision = "26a98710cfe2"
down_revision = "4b0aca631b25"
branch_labels = None
depends_on = None


def upgrade():
    """已确认的历史单用户画布沿原画布归属承接，不改旧请求内容。"""
    op.add_column("generation_canvas_save_receipts", sa.Column("initiator_user_id", sa.String(64)))
    exact = "BINARY tenant_id" if op.get_bind().dialect.name == "mysql" else "tenant_id"
    op.execute(f"""UPDATE generation_canvas_save_receipts SET initiator_user_id = 'admin'
                   WHERE canvas_id IN (SELECT id FROM generation_canvases WHERE {exact} = 'default')""")


def downgrade():
    raise RuntimeError("Restore the matching pre-upgrade backup and application version.")
