"""每个租户一行模型设置，按精确租户标识定位串行锁。"""

import sqlalchemy as sa
from alembic import op

revision = "c92b603d7121"
down_revision = "ef72bbcb801a"
branch_labels = None
depends_on = None


def upgrade():
    db = op.get_bind()
    if db.dialect.name in {"mysql", "mariadb"}:
        op.alter_column(
            "model_settings", "tenant_id", existing_type=sa.String(64),
            type_=sa.String(64, collation="utf8mb4_bin"), existing_nullable=True,
        )
    op.create_index("uq_model_settings_tenant", "model_settings", ["tenant_id"], unique=True)


def downgrade():
    op.drop_index("uq_model_settings_tenant", table_name="model_settings")
    if op.get_bind().dialect.name in {"mysql", "mariadb"}:
        op.alter_column(
            "model_settings", "tenant_id", existing_type=sa.String(64, collation="utf8mb4_bin"),
            type_=sa.String(64), existing_nullable=True,
        )
