"""切换到手动验收卡，保留历史运行与报告。"""
from alembic import op

from app.services.generation_canvas.retirement_upgrade import upgrade_manual_acceptance

revision = '11e1045dec38'
down_revision = 'f8508b71ab05'
branch_labels = None
depends_on = None


def upgrade():
    upgrade_manual_acceptance(op.get_bind())


def downgrade():
    """正文展开和验收要求拆分不可逆，回退需恢复升级前备份。"""
