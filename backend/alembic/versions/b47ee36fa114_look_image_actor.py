"""Keep the actual performer as recorded for each look image."""
import sqlalchemy as sa
from alembic import op

revision = "b47ee36fa114"
down_revision = "a18ef24b1670"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("character_look_images", sa.Column("actual_actor", sa.JSON(none_as_null=True), nullable=True))


def downgrade():
    op.drop_column("character_look_images", "actual_actor")
