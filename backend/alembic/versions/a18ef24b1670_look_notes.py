"""Optional styling notes belong to an individual look."""
import sqlalchemy as sa
from alembic import op

revision = "a18ef24b1670"
down_revision = "c4a24d9d348b"
branch_labels = None
depends_on = None

_FIELDS = ("description", "hair_makeup", "costume", "props", "requirements")


def upgrade():
    for field in _FIELDS:
        op.add_column("character_looks", sa.Column(field, sa.Text(), nullable=True))


def downgrade():
    for field in reversed(_FIELDS):
        op.drop_column("character_looks", field)
