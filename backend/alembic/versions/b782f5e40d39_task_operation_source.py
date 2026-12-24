"""只为新任务记录可信操作来源。旧记录不臆测来源。"""

import sqlalchemy as sa
from alembic import op

revision = "b782f5e40d39"
down_revision = "f372ebd51e83"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("tasks", sa.Column("operation_source", sa.String(16), nullable=True))


def downgrade():
    raise RuntimeError("Restore the matching pre-upgrade backup and application version.")
