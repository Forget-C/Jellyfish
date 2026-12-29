"""Public request and history contracts for the canvas assistant."""

from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from app.schemas.plan_assistant import PlanExchange
from app.schemas.canvas_checks import CanvasCheckIssue
from app.schemas.canvas_assistant_edit import (
    CanvasAssistantApprovalAudit, CanvasAssistantConfirmationIssue, CanvasAssistantConfirmationOutcome,
    CanvasAssistantProposal, CanvasAssistantProposalIssue,
)
from app.schemas.canvas_assistant_generation import CanvasAssistantGenerationRead, CanvasAssistantSkillUse
from app.schemas.canvas_assistant_media import CanvasAssistantAttachment
from app.schemas.canvas_assistant_subtasks import CanvasAssistantSubtask
from app.schemas.canvas_assistant_layout import CanvasAssistantLayout, CanvasAssistantPoint, CardId


from app.schemas.interaction import ChatToolCall, ConversationReset, InteractionSnapshot


class CanvasAssistantDraftContext(BaseModel):
    """Current visible canvas document and the scope locked at send time."""

    check_issue: CanvasCheckIssue | None = Field(None, exclude_if=lambda value: value is None)
    draft: dict = Field(description='当前可见的画布文档，遵循 CanvasDocument 契约')
    revision: int = Field(ge=0)
    scope: Literal['selection', 'canvas', 'auto']
    card_ids: list[str] = Field(default_factory=list)
    layout_positions: dict[CardId, CanvasAssistantPoint] | None = Field(default=None, max_length=1000)

    @model_validator(mode='after')
    def check_selected_cards(self):
        if self.scope == 'selection' and not self.card_ids:
            raise ValueError('Select at least one card')
        return self


class CanvasAssistantReadContext(BaseModel):
    """Read-only snapshot limited to the requested targets and adopted sources."""

    revision: int
    scope: Literal['selection', 'canvas']
    target_card_ids: list[str]
    cards: list[dict]
    display_titles: dict[str, str] = Field(default_factory=dict, exclude_if=lambda value: not value)
    edges: list[dict] = Field(default_factory=list, exclude_if=lambda value: not value)
    check_issue: dict | None = Field(None, exclude_if=lambda value: value is None)
    appearances: dict[str, dict] = Field(default_factory=dict, exclude_if=lambda value: not value)
    production_context: dict[str, dict] = Field(default_factory=dict, exclude_if=lambda value: not value)
    observed_card_ids: list[str] | None = Field(default=None, exclude_if=lambda value: value is None)
    layout_positions: dict[str, CanvasAssistantPoint] | None = Field(default=None, exclude_if=lambda value: value is None)


class CanvasAssistantModelSelection(BaseModel):
    """A null selection follows the configured default text model."""

    model_id: str | None


class CanvasAssistantApprovalSetting(BaseModel):
    """Control automatic approval on the current canvas."""

    approval_mode: Literal['manual', 'automatic']


class CanvasAssistantFieldRevision(BaseModel):
    """Point to an immutable change in an existing proposal group."""

    model_config = ConfigDict(extra='forbid')
    group_id: str = Field(min_length=1, max_length=64)
    change_index: int = Field(ge=0, le=7)


class CanvasAssistantGroupReference(BaseModel):
    """The named group and member identities captured by the clipboard."""

    model_config = ConfigDict(extra='forbid')
    id: str = Field(min_length=1, max_length=64)
    name: str = Field(min_length=1, max_length=255)
    card_ids: list[str] = Field(min_length=1, max_length=20)


class CanvasAssistantCardReference(BaseModel):
    """Explicit read-only reference to cards in another saved canvas."""

    model_config = ConfigDict(extra='forbid')
    canvas_id: str = Field(min_length=1, max_length=64)
    card_ids: list[Annotated[str, StringConstraints(min_length=1, max_length=64)]] = Field(min_length=1, max_length=20)
    groups: list[CanvasAssistantGroupReference] = Field(default_factory=list, max_length=20, exclude_if=lambda value: not value)

    @model_validator(mode='after')
    def check_group_members(self):
        if any(set(group.card_ids) - set(self.card_ids) for group in self.groups):
            raise ValueError('Group references must contain only captured card identities')
        return self



class CanvasAssistantConflictRetry(BaseModel):
    """Select the exact earlier conflict and, for feedback, the card to revise."""

    model_config = ConfigDict(extra='forbid')
    source_id: str = Field(min_length=1, max_length=64)
    group_id: str = Field(min_length=1, max_length=64)
    decision_id: str = Field(min_length=1, max_length=64)
    card_id: str | None = Field(default=None, min_length=1, max_length=200, exclude_if=lambda value: value is None)


class CanvasAssistantConfirmationGroupReference(BaseModel):
    """Identify the proposal group and its conflict decision, if any."""

    model_config = ConfigDict(extra='forbid')
    source_id: str = Field(min_length=1, max_length=64)
    group_id: str | None = Field(default=None, min_length=1, max_length=64)
    decision_id: str | None = Field(default=None, min_length=1, max_length=64)


class CanvasAssistantConfirmationQuestion(BaseModel):
    """Ask for an explanation of the current card without deciding its batch."""

    model_config = ConfigDict(extra='forbid')
    card_id: str = Field(min_length=1, max_length=200)
    groups: list[CanvasAssistantConfirmationGroupReference] = Field(min_length=1, max_length=64)

    @model_validator(mode='after')
    def check_groups(self):
        if len({(item.source_id, item.group_id) for item in self.groups}) != len(self.groups):
            raise ValueError('Confirmation groups must be distinct')
        if any(item.decision_id and not item.group_id for item in self.groups):
            raise ValueError('A conflict decision requires its proposal group')
        return self


CanvasAssistantConfirmationFeedbackIntent = Literal['answer', 'clarify', 'revise']


class CanvasAssistantRetry(BaseModel):
    """Start a new turn. Duplicate billing consent covers only the specified source call."""

    model_config = ConfigDict(extra='forbid')
    source_request_id: str = Field(min_length=1, max_length=64, pattern=r'^[a-zA-Z0-9_-]+$')
    mode: Literal['linked', 'changed_basis', 'independent']
    accept_duplicate_call_id: str | None = Field(default=None, pattern=r'^[a-f0-9]{32}$', exclude_if=lambda value: value is None)


class CanvasAssistantMessage(BaseModel):
    """Send a turn with a stable request identity for retries."""

    request_id: Annotated[str, StringConstraints(min_length=1, max_length=64, pattern=r'^[a-zA-Z0-9_-]+$')]
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=16000)]
    retry: CanvasAssistantRetry | None = Field(default=None, exclude_if=lambda value: value is None)
    stream_reply: bool = Field(default=False, exclude_if=lambda value: not value)
    context: CanvasAssistantDraftContext | None = None
    submit_preview_id: str | None = Field(default=None, pattern=r'^[a-f0-9]{32}$', exclude_if=lambda value: value is None)
    revises: Annotated[str, StringConstraints(min_length=1, max_length=64, pattern=r'^[a-zA-Z0-9_-]+$')] | None = None
    revises_field: CanvasAssistantFieldRevision | None = None
    revises_group_id: str | None = Field(default=None, min_length=1, max_length=64, exclude_if=lambda value: value is None)
    revises_card_id: str | None = Field(default=None, min_length=1, max_length=64, exclude_if=lambda value: value is None)
    repairs: str | None = Field(default=None, min_length=1, max_length=64, exclude_if=lambda value: value is None)
    conflict_retry: CanvasAssistantConflictRetry | None = Field(default=None, exclude_if=lambda value: value is None)
    confirmation_question: CanvasAssistantConfirmationQuestion | None = Field(default=None, exclude_if=lambda value: value is None)
    confirmation_feedback: CanvasAssistantConfirmationQuestion | None = Field(default=None, exclude_if=lambda value: value is None)
    canvas_references: list[CanvasAssistantCardReference] = Field(default_factory=list, max_length=3)
    attachment_file_ids: list[Annotated[str, StringConstraints(min_length=1, max_length=64)]] = Field(
        default_factory=list, max_length=4,
    )

    review_attachment_file_ids: list[str] = Field(
        default_factory=list, max_length=4, exclude_if=lambda value: not value,
        description='Subset of this message’s attachments the creator permits a footage reviewer to receive.',
    )

    @model_validator(mode='after')
    def check_attachment_identity(self):
        other_edit = self.revises or self.repairs or self.canvas_references or self.attachment_file_ids
        if self.retry and (self.confirmation_question or self.confirmation_feedback or self.submit_preview_id or self.conflict_retry):
            raise ValueError('Retry cannot grant confirmation or submission authority')
        if self.confirmation_question and self.confirmation_feedback:
            raise ValueError('Choose one confirmation input mode')
        if (self.confirmation_question or self.confirmation_feedback) and any((
            other_edit, self.context, self.submit_preview_id, self.conflict_retry,
        )):
            raise ValueError('A confirmation input only accepts its displayed confirmation scope')
        if self.submit_preview_id and (self.context is None or other_edit):
            raise ValueError('Submitting a preview requires its displayed document and no other edits')
        if (self.revises_field is not None or self.revises_card_id) and not self.revises:
            raise ValueError('A scoped revision must identify a source proposal')
        if self.revises_group_id and not self.revises_card_id:
            raise ValueError('A scoped group revision must identify the card to revise')
        if self.revises_field is not None and self.revises_card_id:
            raise ValueError('Choose either a field or a card to revise')
        if self.conflict_retry and (self.context is None or other_edit or self.submit_preview_id):
            raise ValueError('A conflict retry requires a canvas context and its own approval scope')
        if len(set(self.attachment_file_ids)) != len(self.attachment_file_ids):
            raise ValueError('Assistant attachments must be distinct')
        allowed = set(self.review_attachment_file_ids)
        if len(allowed) != len(self.review_attachment_file_ids) or not allowed.issubset(self.attachment_file_ids):
            raise ValueError('Review permissions must select distinct attachments from this message')
        return self


class CanvasAssistantReadOnlyPreview(BaseModel):
    """The exact candidate displayed before the user sends it for approval."""

    id: str
    revision: int
    proposal: CanvasAssistantProposal


class CanvasAssistantQuestion(BaseModel):
    """One creative decision requested by a paused assistant turn."""

    id: str
    text: str
    card_selection: bool = Field(default=False, exclude_if=lambda value: not value)
    options: list[str]
    continuation: Literal['same_turn', 'new_turn'] | None = Field(default=None, exclude_if=lambda value: value is None)
    preview: CanvasAssistantReadOnlyPreview | None = Field(default=None, exclude_if=lambda value: value is None)
    proposal_issues: list[CanvasAssistantProposalIssue] | None = Field(default=None, exclude_if=lambda value: value is None)


class CanvasAssistantQuestionAnswer(BaseModel):
    """An answer belongs to exactly one creative question within a turn."""

    model_config = ConfigDict(extra='forbid')
    current_canvas: CanvasAssistantDraftContext | None = Field(default=None, exclude_if=lambda value: value is None)
    question_id: Annotated[str, StringConstraints(min_length=1, max_length=128)]
    answer: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
    continuation: Literal['continue', 'defer'] | None = Field(default=None, exclude_if=lambda value: value is None)


class CanvasAssistantInstruction(BaseModel):
    """A user instruction directed to an already admitted canvas turn."""

    model_config = ConfigDict(extra='forbid')
    request_id: Annotated[str, StringConstraints(min_length=1, max_length=64, pattern=r'^[a-zA-Z0-9_-]+$')]
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]


CanvasAssistantPhase = Literal['waiting_model', 'reasoning', 'generating_proposal', 'validating_proposal']


class CanvasAssistantReadCard(BaseModel):
    """A card identity and its display name at the time it was read."""

    model_config = ConfigDict(extra='forbid')

    canvas_id: str
    card_id: CardId
    name: str
    file_id: str | None = Field(default=None, exclude_if=lambda value: value is None)


class CanvasAssistantCardsRead(BaseModel):
    """The cards newly observed in one assistant read."""

    model_config = ConfigDict(extra='forbid')

    cards: list[CanvasAssistantReadCard]


class CanvasAssistantSkillLoad(BaseModel):
    """Public timing and result for a single load of product skill guidance."""

    id: str
    name: str
    version: str | None = None
    state: Literal['completed', 'failed']
    started_at: datetime
    duration_ms: int = Field(ge=0)


class CanvasAssistantExecutionBudget(BaseModel):
    """The observed active time and available capacity for the pending turn."""

    limit_seconds: int = Field(gt=0)
    used_seconds: int = Field(ge=0)
    remaining_seconds: int = Field(ge=0)
    running: bool


class CanvasAssistantProgress(BaseModel):
    """Evidence available while the leased turn is still running."""

    reply: str | None = Field(default=None, exclude_if=lambda value: value is None)
    streaming: bool | None = Field(default=None, exclude_if=lambda value: value is None)
    error_code: str | None = Field(default=None, exclude_if=lambda value: value is None)
    execution_budget: CanvasAssistantExecutionBudget | None = Field(default=None, exclude_if=lambda value: value is None)
    tool_call: ChatToolCall | None = Field(default=None, exclude_if=lambda value: value is None)
    tool_calls: list[ChatToolCall] = Field(default_factory=list, exclude_if=lambda calls: not calls)
    phase: CanvasAssistantPhase | None = None
    phase_started_at: dict[str, datetime] = Field(default_factory=dict)
    duplicate_call_id: str | None = Field(default=None, exclude_if=lambda value: value is None)
    request_id: str
    scope: Literal['selection', 'canvas'] | None = None
    revision: int | None = None
    target_card_ids: list[str] = Field(default_factory=list)
    observed_card_ids: list[str] = Field(default_factory=list)
    read_cards: list[CanvasAssistantReadCard] = Field(default_factory=list, exclude_if=lambda cards: not cards)
    model_id: str
    skills: list[CanvasAssistantSkillUse] = Field(default_factory=list)
    skill_loads: list[CanvasAssistantSkillLoad] = Field(default_factory=list, exclude_if=lambda loads: not loads)
    attachments: list[CanvasAssistantAttachment] = Field(default_factory=list)
    active_tasks: dict[str, str] = Field(default_factory=dict)
    subtasks: list[CanvasAssistantSubtask] = Field(default_factory=list)


class CanvasAssistantOperation(BaseModel):
    """Request accounting at the end of this turn, including linked predecessors."""

    id: str
    settled_requests: int
    reserved_requests: int
    remaining_requests: int


class CanvasAssistantExchange(BaseModel):
    """A completed turn in the order visible to the user."""

    model_config = ConfigDict(from_attributes=True)

    duplicate_call_id: str | None = Field(default=None, exclude_if=lambda value: value is None)
    request_id: str
    retry: CanvasAssistantRetry | None = Field(default=None, exclude_if=lambda value: value is None)
    operation: CanvasAssistantOperation | None = Field(default=None, exclude_if=lambda value: value is None)
    continued_turn_id: str | None = Field(default=None, exclude_if=lambda value: value is None)
    text: str
    context: CanvasAssistantReadContext | None = None
    attachments: list[CanvasAssistantAttachment] | None = None
    canvas_references: list[CanvasAssistantCardReference] | None = None
    sequence: int
    model_id: str
    reply: str
    revises_group_id: str | None = Field(default=None, exclude_if=lambda value: value is None)
    confirmation_feedback_intent: CanvasAssistantConfirmationFeedbackIntent | None = Field(default=None, exclude_if=lambda value: value is None)
    confirmation_submission: bool = Field(default=False, exclude_if=lambda value: not value)
    confirmation_source_id: str | None = Field(default=None, exclude_if=lambda value: value is None)
    confirmation_outcomes: list[CanvasAssistantConfirmationOutcome] = Field(default_factory=list, exclude_if=lambda value: not value)
    confirmation_child: bool = Field(default=False, exclude_if=lambda value: not value)
    conflict_preview_versions: list[str] = Field(default_factory=list, exclude_if=lambda value: not value)
    confirmation_issues: list[CanvasAssistantConfirmationIssue] = Field(default_factory=list, exclude_if=lambda value: not value)
    proposal: CanvasAssistantProposal | None = None
    preview: CanvasAssistantReadOnlyPreview | None = Field(default=None, exclude_if=lambda value: value is None)
    submitted_preview_id: str | None = Field(default=None, exclude_if=lambda value: value is None)
    proposal_issues: list[CanvasAssistantProposalIssue] | None = None
    revises: str | None = None
    revises_field: CanvasAssistantFieldRevision | None = None
    revises_card_id: str | None = Field(default=None, min_length=1, max_length=64, exclude_if=lambda value: value is None)
    repairs: str | None = Field(default=None, min_length=1, max_length=64, exclude_if=lambda value: value is None)
    conflict_retry: CanvasAssistantConflictRetry | None = Field(default=None, exclude_if=lambda value: value is None)
    skills: list[CanvasAssistantSkillUse] | None = None
    skill_loads: list[CanvasAssistantSkillLoad] = Field(default_factory=list, exclude_if=lambda loads: not loads)
    subtasks: list[CanvasAssistantSubtask] | None = None
    automatic_approval: bool = False
    approval_audit: list[CanvasAssistantApprovalAudit] | None = None
    generation: CanvasAssistantGenerationRead | None = None
    stopped: bool = False
    tool_calls: list[ChatToolCall] = Field(default_factory=list, exclude_if=lambda calls: not calls)
    read_cards: list[CanvasAssistantReadCard] = Field(default_factory=list, exclude_if=lambda cards: not cards)
    progress: CanvasAssistantProgress | None = None
    error_code: str | None = Field(default=None, exclude_if=lambda value: value is None)
    layout: CanvasAssistantLayout | None = None
    question: CanvasAssistantQuestion | None = None
    question_answers: list[CanvasAssistantQuestionAnswer] | None = None
    instructions: list[CanvasAssistantInstruction] | None = None


class CanvasAssistantPendingRequest(CanvasAssistantMessage):
    """Original immutable command available to retry after reconnecting."""


class CanvasAssistantQueuedText(BaseModel):
    """Replace the text of a waiting message while retaining its locked references."""

    model_config = ConfigDict(extra='forbid')
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=16000)]


class CanvasAssistantQueueItem(BaseModel):
    """A recoverable queue entry, distinct from its eventual conversation turn."""

    request_id: str
    turn_id: str | None = None
    state: Literal['queued', 'admitted', 'completed', 'removed']
    message: CanvasAssistantQueuedText


InteractionCapability = Literal['snapshot', 'send', 'events', 'stop', 'approval', 'question', 'queue', 'steer', 'compact', 'reset']


class CanvasAssistantHistory(InteractionSnapshot):
    """Persisted exchanges for the selected canvas."""

    capabilities: tuple[InteractionCapability, ...]
    plan_canvas_sequences: list[int] = Field(default_factory=list, exclude_if=lambda value: not value,
                                               description="本人可在原方案回看的画布轮次")
    plan_turns: list[PlanExchange] | None = Field(default=None, exclude_if=lambda value: value is None,
                                                   description="经首交双向核对的本人方案讨论，仅供查阅")
    turns: list[CanvasAssistantExchange]
    pending_request: CanvasAssistantPendingRequest | None = None
    pending_question: CanvasAssistantQuestion | None = None
    pending_progress: CanvasAssistantProgress | None = None
    pending_instructions: list[CanvasAssistantInstruction] = Field(default_factory=list)
    queue: list[CanvasAssistantQueueItem] = Field(default_factory=list)
    model_id: str | None = None
    approval_mode: Literal['manual', 'automatic'] = 'manual'


CanvasAssistantEventPayload = CanvasAssistantCardsRead | CanvasAssistantExchange | CanvasAssistantQueueItem | ChatToolCall | CanvasAssistantSkillLoad | ConversationReset
