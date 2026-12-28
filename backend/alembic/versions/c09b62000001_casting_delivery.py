"""汇合项目选角与方案交付，保留两侧已部署迁移的独立历史。"""

revision = "c09b62000001"
down_revision = ("c05b12000002", "c09b59000001")
branch_labels = None
depends_on = None


def upgrade() -> None:
    """两条父链已经分别完成选角、名称唯一约束及交付回执变更。"""


def downgrade() -> None:
    """拆回两个父版本，实际结构由各父链的回退规则保护。"""
