"""Allocate canvas names from a shared chapter counter."""
import sqlalchemy as sa
from alembic import op

revision = 'ca03442c7111'
down_revision = 'cc06a2b04121'
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Start the chapter-local sequence before either creation path is used."""
    op.add_column('storyboard_drafts', sa.Column('analysis_revision', sa.Integer(), nullable=True))
    op.add_column('chapters', sa.Column('canvas_serial', sa.Integer(), nullable=False, server_default='0'))


def downgrade() -> None:
    """Remove the sequence without touching names already assigned."""
    op.drop_column('storyboard_drafts', 'analysis_revision')
    op.drop_column('chapters', 'canvas_serial')
