"""Bind canvas run previews to the effective capability for the selected operation."""
from alembic import op
import sqlalchemy as sa

revision = "d14fca0538c2"
down_revision = "b26f91d815aa"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('generation_canvas_previews', sa.Column('capability_hashes', sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column('generation_canvas_previews', 'capability_hashes')
