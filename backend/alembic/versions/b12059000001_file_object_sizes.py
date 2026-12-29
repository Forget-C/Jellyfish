"""冻结登记时原件大小，保存清理时逐对象核实的长度。"""

from alembic import op
import sqlalchemy as sa

revision = "b12059000001"
down_revision = "b12057000001"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("file_deletion_batches", sa.Column("estimates", sa.JSON()))
    op.add_column("files", sa.Column("deletion_sizes", sa.JSON()))


def downgrade():
    op.drop_column("files", "deletion_sizes")
    op.drop_column("file_deletion_batches", "estimates")
