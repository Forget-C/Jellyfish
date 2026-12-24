"""已有项目角色保持未选角。"""

from alembic import op
import sqlalchemy as sa

revision = "730de3ac51fa"
down_revision = "69ad3f92bc11"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("characters", sa.Column("default_actor_id", sa.String(64), nullable=True))
    op.create_index("ix_characters_default_actor_id", "characters", ["default_actor_id"])
    op.create_foreign_key("fk_character_default_actor", "characters", "actors",
                          ["default_actor_id"], ["id"], ondelete="RESTRICT")


def downgrade():
    op.drop_constraint("fk_character_default_actor", "characters", type_="foreignkey")
    op.drop_index("ix_characters_default_actor_id", table_name="characters")
    op.drop_column("characters", "default_actor_id")
