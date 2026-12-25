"""Join the independent character look and file project receipt revisions."""

revision = "da1384e3b67c"
down_revision = ("b5d0ae4c2391", "c941bd302e32")
branch_labels = None
depends_on = None


def upgrade():
    """Each parent owns its tables and data."""


def downgrade():
    """Splitting the heads alone does not remove either parent's data."""
