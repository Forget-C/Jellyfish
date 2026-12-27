"""Optional project creative direction and department requirements."""

from alembic import op
import sqlalchemy as sa

revision = "c08003000001"
down_revision = "c05a04070001"
branch_labels = None
depends_on = None

FIELDS = (
    "creative_direction",
    "directing_requirements",
    "cinematography_requirements",
    "art_requirements",
    "performance_requirements",
    "sound_requirements",
    "editing_requirements",
)


def upgrade():
    for name in FIELDS:
        op.add_column("projects", sa.Column(name, sa.Text(), nullable=True))


def downgrade():
    for name in reversed(FIELDS):
        op.drop_column("projects", name)
