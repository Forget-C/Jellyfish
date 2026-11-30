"""Keep confirmed canvas frames independently of editable documents."""
from alembic import op
import sqlalchemy as sa

revision = "b26f91d815aa"
down_revision = "a9d237cc18e1"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('generation_canvases', sa.Column('frame_selections', sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column('generation_canvases', 'frame_selections')
