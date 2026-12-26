"""Creative requirements belong to one shooting plan."""
from alembic import op
import sqlalchemy as sa

revision = "c08008000001"
down_revision = "c08022000001"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("shooting_plans", sa.Column("requirements", sa.JSON(), nullable=True))


def downgrade():
    op.drop_column("shooting_plans", "requirements")
