"""Record direct actor provenance independently of library copies."""
from alembic import op
import sqlalchemy as sa

revision = "71a512c62f05"
down_revision = "f14156a3b76e"
branch_labels = None
depends_on = None


def upgrade():
    # Historical provenance does not prevent removal of the original actor.
    op.add_column("actors", sa.Column("derived_from_id", sa.String(64), nullable=True))


def downgrade():
    op.drop_column("actors", "derived_from_id")
