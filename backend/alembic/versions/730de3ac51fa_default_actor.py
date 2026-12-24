"""已有项目角色保持未选角。"""

from alembic import op
import sqlalchemy as sa

revision = "730de3ac51fa"
down_revision = "69ad3f92bc11"
branch_labels = None
depends_on = None


def upgrade():
    with op.batch_alter_table("characters") as batch:
        batch.add_column(sa.Column("default_actor_id", sa.String(64), nullable=True))
        batch.create_index("ix_characters_default_actor_id", ["default_actor_id"])
        batch.create_foreign_key(
            "fk_character_default_actor", "actors", ["default_actor_id"], ["id"], ondelete="RESTRICT",
        )


def downgrade():
    with op.batch_alter_table("characters") as batch:
        batch.drop_constraint("fk_character_default_actor", type_="foreignkey")
        batch.drop_index("ix_characters_default_actor_id")
        batch.drop_column("default_actor_id")
