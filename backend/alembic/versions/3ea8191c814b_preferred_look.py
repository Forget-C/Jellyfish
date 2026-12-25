"""Allow a role to recommend a look without changing its image choices."""
from alembic import op
import sqlalchemy as sa

revision = "3ea8191c814b"
down_revision = "da1384e3b67c"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("character_looks", sa.Column("preferred", sa.Boolean(), nullable=False, server_default="0"))


def downgrade():
    op.drop_column("character_looks", "preferred")
