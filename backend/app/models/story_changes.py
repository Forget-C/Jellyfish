"""Durable project receipts and separately expirable restoration data."""
from sqlalchemy import JSON, ForeignKey, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base


class StoryChange(Base):
    """Order high-impact writes under the project lock, independently of normal edits."""

    __tablename__ = "story_changes"
    __table_args__ = (UniqueConstraint("project_id", "request_id"),)

    sequence: Mapped[int] = mapped_column(primary_key=True)
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"))
    request_id: Mapped[str] = mapped_column(String(36))
    operation: Mapped[str] = mapped_column(String(32))
    fingerprint: Mapped[str] = mapped_column(String(64))
    receipt: Mapped[dict] = mapped_column(JSON)
    restore: Mapped[dict | None] = mapped_column(JSON(none_as_null=True))
