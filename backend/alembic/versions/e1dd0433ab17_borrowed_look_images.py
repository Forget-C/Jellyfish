"""Pin a character's borrowed image to its member and original file."""
import sqlalchemy as sa
from alembic import op

revision = "e1dd0433ab17"
down_revision = "d1ac225334c7"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "borrowed_look_images",
        sa.Column("character_id", sa.String(64), sa.ForeignKey("characters.id"), primary_key=True),
        sa.Column("image_id", sa.String(36), sa.ForeignKey("character_look_images.id"), primary_key=True, index=True),
        sa.Column("file_id", sa.String(64), sa.ForeignKey("files.id"), index=True, nullable=False),
        sa.Column("purpose", sa.String(255), nullable=False),
    )


def downgrade():
    op.drop_table("borrowed_look_images")
