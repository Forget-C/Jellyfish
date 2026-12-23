"""Supplementary groups are immutable and never become source decisions."""
from sqlalchemy import JSON, ForeignKey, Index, String
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base


class StoryEvidence(Base):
    """Keep the submitted group intact when the target fact is superseded."""

    __tablename__ = "story_evidence"
    __table_args__ = (Index("ix_story_evidence_fact", "project_id", "fact_id"),)

    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), primary_key=True)
    request_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    subject_id: Mapped[str] = mapped_column(String(36))
    kind: Mapped[str] = mapped_column(String(16))
    fact_id: Mapped[str] = mapped_column(String(36))
    receipt: Mapped[dict] = mapped_column(JSON)


class StoryReview(Base):
    """Append-only decisions. The last review of each fact determines its guard."""

    __tablename__ = "story_reviews"
    __table_args__ = (
        Index("ix_story_review_subject", "project_id", "subject_id"),
        Index("uq_story_review_sequence", "project_id", "fact_id", "sequence", unique=True),
    )

    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), primary_key=True)
    request_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    subject_id: Mapped[str] = mapped_column(String(36))
    kind: Mapped[str] = mapped_column(String(16))
    fact_id: Mapped[str] = mapped_column(String(36))
    field: Mapped[str] = mapped_column(String(64))
    sequence: Mapped[int]
    blocked: Mapped[bool]
    receipt: Mapped[dict] = mapped_column(JSON)
