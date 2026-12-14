"""Record the last atomic storyboard object submission."""
import sqlalchemy as sa
from alembic import op

revision = '5e3d914cf3ba'
down_revision = '102f9e98e9cf'
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Existing drafts have no receipt to replay."""
    op.add_column('storyboard_drafts', sa.Column('adoption_receipt', sa.String(64)))


def downgrade() -> None:
    """Keep all adopted objects and discard only the receipt."""
    op.drop_column('storyboard_drafts', 'adoption_receipt')
