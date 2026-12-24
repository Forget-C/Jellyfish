"""Keep historical look provenance without a live parent dependency."""
import sqlalchemy as sa
from alembic import op

revision = "38c2b76a10ed"
down_revision = "e1dd0433ab17"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("character_looks", sa.Column("derived_from", sa.JSON(), nullable=True))


def downgrade():
    op.drop_column("character_looks", "derived_from")
