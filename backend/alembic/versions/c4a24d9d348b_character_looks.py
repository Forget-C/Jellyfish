"""Independent character looks and their images."""
import sqlalchemy as sa
from alembic import op

revision = "c4a24d9d348b"
down_revision = "730de3ac51fa"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "character_looks",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("character_id", sa.String(64), sa.ForeignKey("characters.id"), nullable=False),
        sa.Column("name", sa.String(255), nullable=False),
        sa.Column("request_id", sa.String(36), nullable=False),
        sa.Column("fingerprint", sa.String(64), nullable=False),
        sa.UniqueConstraint("character_id", "request_id"),
    )
    op.create_table(
        "character_look_images",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("look_id", sa.String(36), sa.ForeignKey("character_looks.id"), index=True, nullable=False),
        sa.Column("file_id", sa.String(64), sa.ForeignKey("files.id"), index=True, nullable=False),
        sa.Column("source", sa.String(32), nullable=False),
        sa.Column("view_angle", sa.String(32), nullable=False),
        sa.Column("is_primary", sa.Boolean(), nullable=False),
        sa.Column("is_view_default", sa.Boolean(), nullable=False),
    )


def downgrade():
    op.drop_table("character_look_images")
    op.drop_table("character_looks")
