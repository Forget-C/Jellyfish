"""项目故事角色的候选与唯一明确默认。"""
from alembic import op
import sqlalchemy as sa

revision = "c05b09000001"
down_revision = "c05b12000001"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("projects", sa.Column("role_casting", sa.JSON(), nullable=True))


def downgrade():
    if op.get_bind().scalar(sa.text("SELECT 1 FROM projects WHERE role_casting IS NOT NULL LIMIT 1")):
        raise RuntimeError("项目已有故事角色选角记录，不能直接回退。")
    op.drop_column("projects", "role_casting")
