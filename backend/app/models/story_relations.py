"""Immutable manual decisions, including the exact receipt returned to the creator."""
from sqlalchemy import JSON, ForeignKey, Index, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base


class StoryRelationDecision(Base):
    """The greatest revision for a relation is its current project setting."""

    __tablename__ = "story_relation_decisions"
    __table_args__ = (UniqueConstraint("project_id", "relation_id", "revision"),
                      Index("ix_story_source", "project_id", "source_id"),
                      Index("ix_story_target", "project_id", "target_id"))

    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), primary_key=True)
    request_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    relation_id: Mapped[str] = mapped_column(String(36))
    source_id: Mapped[str] = mapped_column(String(36))
    target_id: Mapped[str] = mapped_column(String(36))
    revision: Mapped[int]
    receipt: Mapped[dict] = mapped_column(JSON)
