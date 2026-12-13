"""合并分镜候选暂存与手动验收迁移。"""

revision = "9a3c1f60db72"
down_revision = ("2f5ea498fc22", "11e1045dec38")
branch_labels = None
depends_on = None


def upgrade() -> None:
    """两条上游迁移完成后统一版本。"""


def downgrade() -> None:
    """各上游迁移负责对应的回退。"""
