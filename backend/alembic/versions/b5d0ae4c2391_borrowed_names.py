"""Preserve names at borrowing. Historical names cannot be inferred."""
import sqlalchemy as sa
from alembic import op

revision = "b5d0ae4c2391"
down_revision = "cf3748a06216"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("borrowed_look_images", sa.Column("borrowed_source_name", sa.String(255)))
    op.add_column("borrowed_look_images", sa.Column("borrowed_look_name", sa.String(255)))


def downgrade():
    op.drop_column("borrowed_look_images", "borrowed_look_name")
    op.drop_column("borrowed_look_images", "borrowed_source_name")
