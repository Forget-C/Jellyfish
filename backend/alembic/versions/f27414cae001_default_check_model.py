"""Keep the default check model independent from chat and generation."""
import sqlalchemy as sa
from alembic import op

revision = 'f27414cae001'
down_revision = 'cc06a2b04121'
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Leave existing users without an implicit check model."""
    with op.batch_alter_table('model_settings') as table:
        table.add_column(sa.Column('default_check_model_id', sa.String(64), nullable=True, comment='默认验收模型 ID'))
        table.create_foreign_key('fk_settings_check_model', 'models', ['default_check_model_id'], ['id'], ondelete='SET NULL')


def downgrade() -> None:
    """Remove only the check model preference."""
    with op.batch_alter_table('model_settings') as table:
        table.drop_constraint('fk_settings_check_model', type_='foreignkey')
        table.drop_column('default_check_model_id')
