"""将整卡标准转换为共享条目并重定位提示词引用。"""
from alembic import op

from app.services.generation_canvas.standard_upgrade import convert_standards

revision = '49b802df36ac'
down_revision = '93721e69c2be'
branch_labels = None
depends_on = None


def upgrade():
    convert_standards(op.get_bind())


def downgrade():
    """旧标准附带的专用元数据与媒体无法恢复。"""
