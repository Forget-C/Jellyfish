"""Remember explicit casting decisions on each immutable look image."""
import sqlalchemy as sa
from alembic import op

revision = "cf3748a06216"
down_revision = "38c2b76a10ed"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("character_look_images", sa.Column("retained_actor_ids", sa.JSON(none_as_null=True), nullable=True))


def downgrade():
    op.drop_column("character_look_images", "retained_actor_ids")
