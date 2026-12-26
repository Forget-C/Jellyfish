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


class StorySourceChange(Base):
    """A withdrawal only concerns one citation of one atomic fact."""

    __tablename__ = "story_source_changes"
    __table_args__ = (Index("uq_story_source_sequence", "project_id", "fact_id", "sequence", unique=True),)

    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), primary_key=True)
    request_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    fact_id: Mapped[str] = mapped_column(String(36))
    sequence: Mapped[int]
    receipt: Mapped[dict] = mapped_column(JSON)


class StoryPending(Base):
    """Current unsupported facts for bounded reads, updated under the project lock."""

    __tablename__ = "story_pending"
    __table_args__ = (Index("ix_story_pending_subject", "project_id", "subject_id"),)

    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), primary_key=True)
    fact_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    subject_id: Mapped[str] = mapped_column(String(36))
    kind: Mapped[str] = mapped_column(String(16))
    field: Mapped[str] = mapped_column(String(64))


class SuggestionDecision(Base):
    """已保存章稿的核对决定，不赋予任何项目事实或出处。"""

    __tablename__ = "suggestion_decisions"
    __table_args__ = (Index("ix_suggestion_scope", "project_id", "scope", "id"),)

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"))
    scope: Mapped[str] = mapped_column(String(64))
    basis: Mapped[str] = mapped_column(String(64))
    action: Mapped[str] = mapped_column(String(16))
    reason: Mapped[str] = mapped_column(String(255))


class StoryChapterSource(Base):
    """按原决定追到正式章史位置。删章时保留失效引用，不保存原文副本。"""

    __tablename__ = "story_chapter_sources"
    __table_args__ = (Index("ix_story_chapter_source", "project_id", "chapter_id"),)

    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), primary_key=True)
    request_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    fact_id: Mapped[str] = mapped_column(String(36))
    chapter_id: Mapped[str] = mapped_column(String(64))
    history_id: Mapped[int]
    owner: Mapped[str] = mapped_column(String(255))
    start: Mapped[int]
    end: Mapped[int]


class ChapterUpdateReceipt(Base):
    """保留一次可选项目更新各组的原始结果，读取时另核对当前章史。"""
    __tablename__ = "chapter_update_receipts"

    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), primary_key=True)
    request_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    chapter_id: Mapped[str] = mapped_column(String(64))
    initiator_user_id: Mapped[str] = mapped_column(String(64))
    fingerprint: Mapped[str] = mapped_column(String(64))
    result: Mapped[dict] = mapped_column(JSON)
