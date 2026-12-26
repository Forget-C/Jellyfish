"""Store one adopted script and its source per chapter."""
from alembic import op
import sqlalchemy as sa

revision = "a714de36bd04"
down_revision = "f14156a3b76e"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("chapters", sa.Column("structured_script", sa.JSON(), nullable=True))


def downgrade():
    op.drop_column("chapters", "structured_script")
