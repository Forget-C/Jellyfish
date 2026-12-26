"""Participant arrangements belong to one shooting plan."""
from alembic import op
import sqlalchemy as sa

revision = "c08016000001"
down_revision = "c08008000001"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("shooting_plans", sa.Column("arrangements", sa.JSON(), nullable=True))


def downgrade():
    op.drop_column("shooting_plans", "arrangements")
