"""Immutable manual decisions, including the exact receipt returned to the creator."""
from sqlalchemy import JSON, ForeignKey, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base


class StoryDecision(Base):
    """The greatest revision for an identity is its current project setting."""

    __tablename__ = "story_decisions"
    __table_args__ = (UniqueConstraint("project_id", "identity_id", "revision"),)

    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), primary_key=True)
    request_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    identity_id: Mapped[str] = mapped_column(String(36))
    revision: Mapped[int]
    receipt: Mapped[dict] = mapped_column(JSON)
