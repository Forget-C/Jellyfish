"""Store reusable script guidance per chapter."""
from alembic import op
import sqlalchemy as sa

revision = "b728df05fa28"
down_revision = "a714de36bd04"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("chapters", sa.Column("script_guidance", sa.JSON(), nullable=True))


def downgrade():
    op.drop_column("chapters", "script_guidance")
