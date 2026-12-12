"""移除退役设计卡。升级期间须暂停应用写入和任务消费。"""
from alembic import op

from app.services.generation_canvas.retirement_cleanup import retire_designs

revision = 'c8a7d2264f23'
down_revision = 'f27414cae001'
branch_labels = None
depends_on = None


def upgrade():
    retire_designs(op.get_bind())


def downgrade():
    """本次仅清理数据，退役卡内容不可恢复。"""
