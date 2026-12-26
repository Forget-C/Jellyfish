"""Locate a chapter-backed decision without copying the original text."""
from alembic import op
import sqlalchemy as sa

revision = "a64b22000001"
down_revision = "a64b19000001"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "story_chapter_sources",
        sa.Column("project_id", sa.String(64), sa.ForeignKey("projects.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("request_id", sa.String(36), primary_key=True),
        sa.Column("fact_id", sa.String(36), nullable=False),
        sa.Column("chapter_id", sa.String(64), nullable=False),
        sa.Column("history_id", sa.Integer(), nullable=False),
        sa.Column("owner", sa.String(255), nullable=False),
        sa.Column("start", sa.Integer(), nullable=False),
        sa.Column("end", sa.Integer(), nullable=False),
    )
    op.create_index("ix_story_chapter_source", "story_chapter_sources", ["project_id", "chapter_id"])


def downgrade():
    op.drop_table("story_chapter_sources")
