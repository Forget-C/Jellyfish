"""Persistence for a canvas-scoped assistant conversation."""

from datetime import datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, ForeignKeyConstraint, Index, Integer, JSON, LargeBinary, String, Text, UniqueConstraint
from sqlalchemy.dialects.mysql import MEDIUMBLOB, MEDIUMTEXT
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base


class CanvasAssistantSession(Base):
    """One session per persisted canvas. Its row serializes conversation turns."""

    __tablename__ = 'canvas_assistant_sessions'

    canvas_id: Mapped[str] = mapped_column(
        ForeignKey('generation_canvases.id', ondelete='CASCADE'), primary_key=True,
    )
    sequence: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    event_cursor: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default='0')
    conversation_generation: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default='0')
    pending_token: Mapped[str | None] = mapped_column(String(32), nullable=True)
    pending_until: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    pending_request: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    pending_checkpoint: Mapped[bytes | None] = mapped_column(
        LargeBinary().with_variant(MEDIUMBLOB(), 'mysql'), nullable=True,
    )
    model_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    compaction: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    approval_mode: Mapped[str] = mapped_column(String(12), nullable=False, server_default='manual')
    approval_revision: Mapped[int] = mapped_column(Integer, nullable=False, server_default='0')


class CanvasAssistantTurn(Base):
    """A completed user-and-assistant exchange doubles as its replay receipt."""

    __tablename__ = 'canvas_assistant_turns'
    __table_args__ = (
        UniqueConstraint('canvas_id', 'sequence', name='uq_canvas_assistant_turn_sequence'),
    )

    canvas_id: Mapped[str] = mapped_column(
        ForeignKey('canvas_assistant_sessions.canvas_id', ondelete='CASCADE'), primary_key=True,
    )
    request_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    sequence: Mapped[int] = mapped_column(Integer, nullable=False)
    model_id: Mapped[str] = mapped_column(String(64), nullable=False)
    text: Mapped[str] = mapped_column(Text, nullable=False)
    reply: Mapped[str] = mapped_column(Text().with_variant(MEDIUMTEXT(), 'mysql'), nullable=False)
    context: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    execution_progress: Mapped[dict | None] = mapped_column(JSON(none_as_null=True))
    tool_results: Mapped[dict[str, str | dict] | None] = mapped_column(JSON, nullable=True)
    canvas_references: Mapped[list[dict] | None] = mapped_column(JSON, nullable=True)
    proposal: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    proposal_receipt: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    proposal_issues: Mapped[list[dict] | None] = mapped_column(JSON, nullable=True)
    approval_checkpoint: Mapped[bytes | None] = mapped_column(
        LargeBinary().with_variant(MEDIUMBLOB(), 'mysql'), nullable=True,
    )
    revises: Mapped[str | None] = mapped_column(String(64), nullable=True)
    repairs: Mapped[str | None] = mapped_column(String(64), nullable=True)
    revises_field: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    skills: Mapped[list[dict] | None] = mapped_column(JSON, nullable=True)
    subtasks: Mapped[list[dict] | None] = mapped_column(JSON, nullable=True)
    attachments: Mapped[list[dict] | None] = mapped_column(JSON, nullable=True)
    approval_audit: Mapped[list[dict] | None] = mapped_column(JSON, nullable=True)
    approval_requests: Mapped[dict[str, str] | None] = mapped_column(JSON, nullable=True)
    expired_approval_kinds: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)
    question_answers: Mapped[list[dict] | None] = mapped_column(JSON, nullable=True)
    instructions: Mapped[list[dict] | None] = mapped_column(JSON, nullable=True)
    stopped: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default='0')
    layout: Mapped[dict | None] = mapped_column(JSON, nullable=True)

    @property
    def conflict_preview_versions(self):
        """Project the exact versions belonging to a batch re-preview."""
        receipt = self.proposal_receipt or {}
        if not receipt.get('_conflict_preview_root'):
            return []
        return [item['version_id'] for item in receipt.get('_conflict_confirmation_results', {}).values()
                if item.get('version_id')]

    @property
    def confirmation_issues(self):
        """Project group-specific failures on an accepted user submission."""
        return (self.proposal_receipt or {}).get('_confirmation_issues', [])

    @property
    def confirmation_submission(self):
        """Identify a user turn recording an explicit confirmation batch."""
        return bool((self.proposal_receipt or {}).get('_confirmation_submission'))

    @property
    def confirmation_feedback_intent(self):
        """Replay an interpretation without granting approval or changing its scope."""
        return (self.proposal_receipt or {}).get('_confirmation_feedback_intent')

    @property
    def confirmation_source_id(self):
        """Associate the result with its original proposal or preview."""
        return (self.proposal_receipt or {}).get('_confirmation_source_id')

    @property
    def confirmation_outcomes(self):
        """Return only outcomes recorded for this submission."""
        return (self.proposal_receipt or {}).get('_confirmation_outcomes', [])

    @property
    def confirmation_child(self):
        """Identify follow-up work started by an existing user confirmation."""
        return bool((self.proposal_receipt or {}).get('_confirmation_child'))

    @property
    def preview(self):
        """Project only the public display of the server-held preview."""
        return (self.proposal_receipt or {}).get('_preview')

    @property
    def revises_group_id(self):
        """Retain the exact group scope of a selective revision."""
        return (self.proposal_receipt or {}).get('_revises_group_id')

    @property
    def revises_card_id(self):
        """Preserve the selected proposal card for exact turn replay."""
        return (self.proposal_receipt or {}).get('_revises_card_id')

    @property
    def conflict_retry(self):
        """Link this fresh approval to the exact original conflict."""
        return (self.proposal_receipt or {}).get('_conflict_retry')

    @property
    def continued_turn_id(self):
        """Identify the single turn admitted by explicit budget continuation."""
        return (self.proposal_receipt or {}).get('_continued_turn_id')

    @property
    def submitted_preview_id(self):
        """Preserve the association in history and on exact replay."""
        return (self.proposal_receipt or {}).get('_submitted_preview_id')


class CanvasAssistantPreview(Base):
    """A validated proposal awaiting explicit submission rather than a decision."""

    __tablename__ = 'canvas_assistant_previews'
    tenant_id: Mapped[str] = mapped_column(String(64))
    initiator_user_id: Mapped[str | None] = mapped_column(String(64))

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    canvas_id: Mapped[str] = mapped_column(String(64))
    project_id: Mapped[str | None] = mapped_column(String(64))
    source_id: Mapped[str] = mapped_column(String(64))
    model_id: Mapped[str] = mapped_column(String(64))
    basis: Mapped[str] = mapped_column(String(64))
    draft: Mapped[bool] = mapped_column(Boolean)
    snapshot: Mapped[dict] = mapped_column(JSON)
    submitted_source: Mapped[str | None] = mapped_column(String(64))


class CanvasAssistantQueuedMessage(Base):
    """A queued message keeps its own request identity before receiving a turn ID."""

    __tablename__ = 'canvas_assistant_queue'
    __table_args__ = (
        Index('ix_canvas_assistant_queue_order', 'canvas_id', 'state', 'position'),
        UniqueConstraint('canvas_id', 'turn_id', name='uq_canvas_assistant_queue_turn'),
    )

    canvas_id: Mapped[str] = mapped_column(
        ForeignKey('canvas_assistant_sessions.canvas_id', ondelete='CASCADE'), primary_key=True,
    )
    request_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    position: Mapped[int] = mapped_column(Integer, nullable=False)
    state: Mapped[str] = mapped_column(String(12), nullable=False)
    turn_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    request_digest: Mapped[str] = mapped_column(String(64), nullable=False)
    command: Mapped[dict] = mapped_column(JSON, nullable=False)


class CanvasAssistantEvent(Base):
    """An immutable update ordered within one assistant conversation."""

    __tablename__ = 'canvas_assistant_events'

    canvas_id: Mapped[str] = mapped_column(
        ForeignKey('canvas_assistant_sessions.canvas_id', ondelete='CASCADE'), primary_key=True,
    )
    cursor: Mapped[int] = mapped_column(Integer, primary_key=True)
    source_id: Mapped[str] = mapped_column(String(64), nullable=False)
    kind: Mapped[str] = mapped_column(String(40), nullable=False)
    payload: Mapped[dict] = mapped_column(JSON, nullable=False)
    created_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)


class CanvasAssistantGeneration(Base):
    """A user-approved quantity for one model card, independent of model replies."""

    __tablename__ = 'canvas_assistant_generations'
    initiator_user_id: Mapped[str | None] = mapped_column(String(64))
    __table_args__ = (
        ForeignKeyConstraint(('canvas_id', 'source_id'),
            ('canvas_assistant_turns.canvas_id', 'canvas_assistant_turns.request_id'), ondelete='CASCADE'),
        Index('ix_canvas_assistant_generation_queue', 'state', 'created_at'),
        Index('ix_canvas_assistant_generation_review', 'review_state', 'created_at'),
    )

    canvas_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    source_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    card_id: Mapped[str] = mapped_column(String(64), nullable=False)
    requested_count: Mapped[int] = mapped_column(Integer, nullable=False)
    state: Mapped[str] = mapped_column(String(24), nullable=False)
    expected_revision: Mapped[int] = mapped_column(Integer, nullable=False)
    basis_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    input_approval: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    event_digest: Mapped[str | None] = mapped_column(String(64), nullable=True)
    event_checked_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    events_closed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default='0')
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    review_request: Mapped[str | None] = mapped_column(Text, nullable=True)
    review_state: Mapped[str | None] = mapped_column(String(16), nullable=True)
    review_results: Mapped[list[dict] | None] = mapped_column(JSON, nullable=True)
    review_token: Mapped[str | None] = mapped_column(String(32), nullable=True)
    review_lease_until: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)


class PlanAssistantTurn(Base):
    """按章节和方案保存只读对话。请求先占位，断线重送不得再次推理。"""

    __tablename__ = "plan_assistant_turns"
    __table_args__ = (
        ForeignKeyConstraint(["chapter_id", "plan_id"], ["shooting_plans.chapter_id", "shooting_plans.id"],
                             ondelete="CASCADE"),
        UniqueConstraint("chapter_id", "plan_id", "initiator", "request_id", name="uq_plan_assistant_request"),
    )

    chapter_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    plan_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    sequence: Mapped[int] = mapped_column(Integer, primary_key=True)
    request_id: Mapped[str] = mapped_column(String(36))
    pending_request: Mapped[dict] = mapped_column(JSON)
    pending_token: Mapped[str] = mapped_column(String(32))
    initiator: Mapped[str] = mapped_column(String(64), primary_key=True)
    model_id: Mapped[str] = mapped_column(String(64))
    label: Mapped[str] = mapped_column(Text)
    reply: Mapped[str | None] = mapped_column(Text().with_variant(MEDIUMTEXT(), "mysql"))
    skills: Mapped[list | None] = mapped_column(JSON)
    pending_until: Mapped[datetime | None] = mapped_column(DateTime)

    @property
    def after_canvas_sequence(self):
        """方案轮次受理时可见的画布位置。首交前没有画布。"""
        return self.pending_request.get("after_canvas_sequence", 0)

    @property
    def command(self):
        return self.pending_request["command"]

    @property
    def execution_progress(self):
        return self.pending_request["execution_progress"]
