"""供应商配置名称沿用原类型和大小写规则，限定于当前租户。"""

from alembic import op

revision = "29bd11ccc4df"
down_revision = "26a98710cfe2"
branch_labels = None
depends_on = None


def upgrade():
    if op.get_bind().dialect.name == "mysql":
        op.execute("""ALTER TABLE providers
            MODIFY tenant_id VARCHAR(64) COLLATE utf8mb4_bin NULL,
            DROP INDEX uq_provider_config_name,
            ADD UNIQUE INDEX uq_provider_config_name (tenant_id, provider_key, name)""")
    else:
        op.drop_index("uq_provider_config_name", table_name="providers")
        op.create_index("uq_provider_config_name", "providers", ["tenant_id", "provider_key", "name"], unique=True)


def downgrade():
    raise RuntimeError("Restore the matching pre-upgrade backup and application version.")
