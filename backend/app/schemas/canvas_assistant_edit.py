"""Typed single-card changes offered by the canvas assistant."""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, PrivateAttr, StringConstraints, ValidationInfo, computed_field, field_validator, model_validator

from app.schemas.canvas_assistant_generation import CanvasAssistantGenerationRead
from app.schemas.canvas_assistant_structure import (
    AddCanvasCardTarget, AddCatalogCard, AddModelCard, AddTextCard,
    ConnectCards, VideoTextUse, VideoCharacterUse,
)
from app.schemas.generation_canvas import CanvasRead, CanvasSaved


from app.schemas.canvas_edit_intents import (
    CanvasEditTarget as CanvasAssistantEditTarget,
    CanvasFieldTarget as CanvasAssistantFieldTarget,
    CanvasRemovalTarget as CanvasAssistantRemovalTarget,
)


class PromptDraftPreview(BaseModel):
    """来自候选文档编译的提交预览，只包含画布公开参数。"""
    model_id: str | None
    text: str
    parameters: dict[str, str | int | bool]
    uses: dict[str, list[str]]
    diagnostics: list[str]
    shot_card_id: str | None = Field(None, exclude_if=lambda value: value is None)
    segment_index: int | None = Field(None, exclude_if=lambda value: value is None)
    segment_count: int | None = Field(None, exclude_if=lambda value: value is None)


class CanvasAssistantChange(BaseModel):
    """Preview of one typed change associated with its originating turn."""

    card_id: str
    card_name: str
    target: CanvasAssistantEditTarget
    before: str
    after: str
    origin_reference: str | None = Field(default=None, exclude_if=lambda value: value is None)
    copy_of: str | None = Field(default=None, exclude_if=lambda value: value is None)
    prompt_preview: PromptDraftPreview | None = Field(default=None, exclude_if=lambda value: value is None)
    impact_fingerprint: str | None = Field(default=None, exclude_if=lambda value: value is None)
ProposalState = Literal['pending', 'rejected', 'applied', 'superseded']


class CanvasAssistantIndependentReview(BaseModel):
    """Audit details from the independently prompted approval model."""

    status: Literal['approved', 'manual_required', 'unavailable', 'blocked']
    reviewer_model_id: str | None = None
    policy: Literal['canvas-approval-v1'] = 'canvas-approval-v1'
    reason: str


class CanvasAssistantApprovalAudit(BaseModel):
    """A decision associated with the message on which it was taken."""

    source_id: str
    mode: Literal['manual', 'automatic']
    executor: Literal['canvas-edit-worker', 'canvas-editor'] | None = Field(default=None, exclude_if=lambda value: value is None)
    action: Literal['approve', 'reject']
    outcome: Literal['approved', 'applied', 'rejected', 'partial', 'conflict', 'failed', 'blocked', 'manual_required']
    conflicts: list['CanvasAssistantEditConflict'] | None = Field(default=None, exclude_if=lambda value: value is None)
    kept_current: bool = Field(default=False, exclude_if=lambda value: not value)
    already_satisfied: bool = Field(default=False, exclude_if=lambda value: not value)
    abandoned: bool = Field(default=False, exclude_if=lambda value: not value)
    review: CanvasAssistantIndependentReview | None = Field(default=None, exclude_if=lambda value: value is None)
    group_ids: list[str] | None = None
    decision_id: str | None = Field(default=None, exclude_if=lambda value: value is None)


class CanvasAssistantEditGroup(BaseModel):
    """One selectable group of changes which share an approval decision."""

    id: str
    title: str
    suggestion: str | None = Field(None, max_length=500, exclude_if=lambda value: value is None)
    edits: list[CanvasAssistantChange]
    state: ProposalState = 'pending'
    reviewed_cards: list[str] = Field(default_factory=list, exclude_if=lambda value: not value)

    @computed_field
    @property
    def review_cards(self) -> list[str]:
        """Card identities the user must review before the group can be approved."""
        cards = []
        for edit in self.edits:
            if isinstance(edit.target, ConnectCards):
                continue
            cards.append(edit.card_id)
            added = getattr(edit.target, 'reference_card_id', None) or getattr(edit.target, 'copy_card_id', None)
            if added:
                cards.append(added)
        return list(dict.fromkeys(cards or [edit.card_id for edit in self.edits]))


class CanvasAssistantProposal(CanvasAssistantChange):
    """A legacy single change or a set of independently selectable groups."""

    state: ProposalState = 'pending'
    groups: list[CanvasAssistantEditGroup] | None = None


class CanvasAssistantConfirmationChoice(BaseModel):
    """One explicitly selected action for an independent approval group."""

    model_config = ConfigDict(extra='forbid')
    group_id: str = Field(min_length=1, max_length=64)
    action: Literal['approve', 'reject', 'revise']
    card_id: str | None = Field(None, min_length=1, max_length=200)
    feedback: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=16000)] | None = None


class CanvasAssistantVersionConfirmationChoice(CanvasAssistantConfirmationChoice):
    """One choice on the actual proposal version presented within a shared preview."""

    source_id: str = Field(min_length=1, max_length=64)


class CanvasAssistantConfirmationIssue(BaseModel):
    """An independent group the confirmation batch could not handle."""

    group_id: str
    title: str
    reason: str
    source_id: str | None = Field(default=None, exclude_if=lambda value: value is None)
    decision_id: str | None = Field(default=None, exclude_if=lambda value: value is None)


class CanvasAssistantConfirmationOutcome(BaseModel):
    """Result of one group in the submitted confirmation batch."""

    source_id: str
    group_id: str
    card_ids: list[str]
    title: str
    status: Literal['applied', 'rejected', 'retained', 'already_satisfied', 'pending_confirmation', 'failed', 'processing']
    reason: str | None = Field(default=None, exclude_if=lambda value: value is None)


class CanvasAssistantConflictConfirmationChoice(BaseModel):
    """One decision about a specific execution conflict."""

    model_config = ConfigDict(extra='forbid')
    source_id: str = Field(min_length=1, max_length=64)
    group_id: str = Field(min_length=1, max_length=64)
    decision_id: str = Field(min_length=1, max_length=64)
    action: Literal['keep_current', 'repreview', 'revise', 'abandon']
    card_id: str | None = Field(None, min_length=1, max_length=200)
    feedback: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=16000)] | None = None
    pending_version_ids: list[Annotated[str, StringConstraints(min_length=1, max_length=64)]] | None = Field(
        None, exclude_if=lambda value: value is None,
    )


class CanvasAssistantProposalDecision(BaseModel):
    """Decide on a stored proposal at the editor's current saved revision."""

    model_config = ConfigDict(extra='forbid')
    action: Literal['approve', 'reject', 'keep_current', 'resolve_conflicts', 'repreview_conflicts', 'approve_conflict_versions']
    expected_revision: int = Field(ge=0)
    decision_id: Annotated[str, StringConstraints(min_length=1, max_length=64, pattern=r'^[A-Za-z0-9_-]+$')] | None = None
    group_ids: list[str] | None = Field(None, min_length=1, max_length=8)
    approval_mode: Literal['manual', 'automatic'] = 'manual'
    approve_layout: bool = False
    review_card_id: str | None = Field(None, min_length=1, max_length=200)
    confirmation_text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=16000)] | None = None
    confirmation_choices: list[CanvasAssistantConfirmationChoice] | None = Field(None, min_length=1, max_length=8, exclude_if=lambda value: value is None)
    confirmation_version_choices: list[CanvasAssistantVersionConfirmationChoice] | None = Field(
        None, min_length=1, exclude_if=lambda value: value is None,
    )
    conflict_choices: list[CanvasAssistantConflictConfirmationChoice] | None = Field(
        None, min_length=1, exclude_if=lambda value: value is None,
    )


class CanvasAssistantEditConflict(BaseModel):
    """Current field value which prevents a group from being applied."""

    group_id: str
    card_id: str
    target: CanvasAssistantEditTarget
    current: str | None
    original: str | None = Field(default=None, exclude_if=lambda value: value is None)
    suggested: str | None = Field(default=None, exclude_if=lambda value: value is None)


class CanvasAssistantProposalResult(BaseModel):
    """Approval status and the canonical canvas after a successful save."""

    proposal: CanvasAssistantProposal
    receipt: CanvasSaved | None = None
    canvas: CanvasRead | None = None
    conflicts: list[CanvasAssistantEditConflict] = Field(default_factory=list)
    generation: CanvasAssistantGenerationRead | None = None
    confirmation_applied_groups: list[str] | None = Field(default=None, exclude_if=lambda value: value is None)
    confirmation_in_progress: bool = Field(default=False, exclude_if=lambda value: not value)
    automatic_review: CanvasAssistantIndependentReview | None = None
    graph_resumed: bool = False
    replayed: bool = Field(default=False, exclude=True)
    _execution_results: dict[str, tuple[str, str | None]] = PrivateAttr(default_factory=dict)

    def set_execution_results(self, results: dict[str, tuple[str, str | None]]) -> None:
        """Keep exact group receipts available to the enclosing confirmation service."""
        self._execution_results = results

    def execution_result(self, group_id: str) -> tuple[str, str | None]:
        """Read a terminal group state or report that it is still processing."""
        return self._execution_results.get(group_id, ('processing', None))


CanvasAssistantEditText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=16000)]


class ProposedFieldEdit(BaseModel):
    """Model request to preview one existing field."""

    model_config = ConfigDict(extra='forbid')
    card_id: str
    target: CanvasAssistantFieldTarget
    text: CanvasAssistantEditText


class ProposedEditGroup(BaseModel):
    """Model-supplied description of changes which must be applied together."""

    model_config = ConfigDict(extra='forbid')
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
    edits: list[ProposedFieldEdit] = Field(min_length=1)


class ProposedBatchField(BaseModel):
    """Edit an existing scoped field as part of a batch."""
    model_config = ConfigDict(extra='forbid')
    kind: Literal['edit_field']
    change: ProposedFieldEdit


class ProposedBatchModelCard(AddModelCard):
    """Accept a video duration alongside the prompt in the model-facing creation command."""

    seconds: int | None = Field(default=None, gt=0, strict=True,
                               description='仅用于视频模型卡。整段生成时长，填写正整数秒。')

    @field_validator('seconds', mode='before')
    @classmethod
    def normalize_video_seconds(cls, value):
        """Accept whole JSON numbers without rounding fractional designs or coercing booleans."""
        if isinstance(value, float) and value.is_integer():
            return int(value)
        return value

    @field_validator('seconds')
    @classmethod
    def validate_video_duration(cls, value, info: ValidationInfo):
        if value is not None and info.data.get('modality') != 'video':
            raise ValueError('只有视频模型卡可以填写 seconds。')
        return value


class ProposedBatchCard(AddCanvasCardTarget):
    """Name a new card within an approval group so subsequent changes can connect it."""
    kind: Literal['add_card']
    card: Annotated[AddTextCard | ProposedBatchModelCard | AddCatalogCard, Field(discriminator='kind')]
    copy_of: str | None = Field(default=None, description='Existing source card ID. Use only for an explicitly requested additional copy.')
    reference: Annotated[str, StringConstraints(min_length=1, max_length=64, pattern=r'^[A-Za-z0-9_-]+$')]

    @model_validator(mode='before')
    @classmethod
    def unwrap_model_change(cls, value):
        """Accept the model's edit-style envelope while retaining strict card validation."""
        if isinstance(value, dict) and value.keys() == {'kind', 'change'}:
            fields = value['change']
            if isinstance(fields, dict) and {'reference', 'card'} <= fields.keys() <= {'reference', 'card', 'display_title', 'copy_of'}:
                return {'kind': value['kind'], **fields}
        return value


class ProposedBatchRemoval(BaseModel):
    """Remove a card or release an adopted source within the selected scope."""
    model_config = ConfigDict(extra='forbid')
    kind: Literal['remove']
    card_id: str
    target: CanvasAssistantRemovalTarget


class ProposedBatchConnection(ConnectCards):
    """Accept the same model envelope as other batch operations for checkpoint replay."""

    @model_validator(mode='before')
    @classmethod
    def unwrap_model_change(cls, value):
        if isinstance(value, dict) and value.keys() == {'kind', 'change'}:
            endpoints = value['change']
            if isinstance(endpoints, dict) and endpoints.keys() == cls.model_fields.keys() - {'kind'}:
                return {'kind': value['kind'], **endpoints}
        return value


class CanvasAssistantProposalIssue(BaseModel):
    """A preview failure scoped to an original, one-based group and operation."""

    message: str
    candidate_ids: list[str] | None = Field(default=None, exclude_if=lambda value: value is None)
    group: int | None = None
    operation: int | None = None
    field: str | None = None
    source_card: str | None = None
    target_card: str | None = None


class ProposedCanvasBatchGroup(BaseModel):
    """One independently executable set of dependent changes."""
    model_config = ConfigDict(extra='forbid')
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
    suggestion: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)] | None = Field(
        None, description='用一两句话说明建议的处理方式和理由，供用户在确认卡上核对。',
    )
    changes: list[Annotated[
        ProposedBatchField | ProposedBatchCard | ProposedBatchRemoval | ProposedBatchConnection | VideoTextUse | VideoCharacterUse, Field(discriminator='kind'),
    ]] = Field(min_length=1)

    @model_validator(mode='before')
    @classmethod
    def use_single_card_title(cls, value):
        """A single named new card also identifies its approval group."""
        match value:
            case {'changes': [{'kind': 'add_card', 'display_title': str() as title}]} if 'title' not in value:
                return {**value, 'title': title[:100]}
        return value


ProposedCanvasBatch = Annotated[list[ProposedCanvasBatchGroup], Field(min_length=1, max_length=8)]


class TextCanvasBatchResponse(BaseModel):
    """Structured output from a text model. It describes a preview only."""
    model_config = ConfigDict(extra='forbid')
    reply: CanvasAssistantEditText
    groups: ProposedCanvasBatch
