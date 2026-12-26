"""Chapter shooting plans on adopted scripts."""
from alembic import op
import sqlalchemy as sa

revision = "c08004000001"
down_revision = "c08003000001"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "shooting_plans",
        sa.Column("chapter_id", sa.String(64), sa.ForeignKey("chapters.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("initial_name", sa.String(128), nullable=False),
        sa.Column("name", sa.String(128), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("basis_version", sa.String(64), nullable=False),
        sa.Column("structured_script", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )


def downgrade():
    op.drop_table("shooting_plans")
