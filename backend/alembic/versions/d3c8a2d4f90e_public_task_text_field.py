"""Store public task text capability separately from execution snapshots."""

import sqlalchemy as sa
from alembic import op

revision = "d3c8a2d4f90e"
down_revision = "e70274ff551b"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("tasks", sa.Column("public_text_field", sa.String(128), nullable=True))


def downgrade() -> None:
    op.drop_column("tasks", "public_text_field")
