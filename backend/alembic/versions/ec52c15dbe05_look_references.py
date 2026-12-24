"""Keep explicit reference pictures per character look."""
import sqlalchemy as sa
from alembic import op

revision = "ec52c15dbe05"
down_revision = "b47ee36fa114"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("character_looks", sa.Column("references", sa.JSON(none_as_null=True), nullable=True))


def downgrade():
    op.drop_column("character_looks", "references")
