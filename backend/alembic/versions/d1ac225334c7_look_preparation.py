"""Distinguish new preparations from looks whose last image was removed."""
import sqlalchemy as sa
from alembic import op

revision = "d1ac225334c7"
down_revision = "ec52c15dbe05"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("character_looks", sa.Column("awaiting_first_image", sa.Boolean(),
                                             server_default=sa.false(), nullable=False))


def downgrade():
    op.drop_column("character_looks", "awaiting_first_image")
