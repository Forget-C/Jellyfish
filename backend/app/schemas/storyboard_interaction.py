"""Public question and dialogue for one interactive storyboard task."""

from typing import Literal

from pydantic import BaseModel, Field

from app.core.contracts.directing.scene_storyboard import StoryboardUserIssue
from app.core.contracts.directing.storyboard_interaction import StoryboardQuestion
from app.schemas.interaction import ChatToolCall


class StoryboardDialogueMessage(BaseModel):
    """One committed result or creator decision displayed in a chat bubble."""

    id: str
    role: Literal['user', 'assistant']
    text: str
    question_id: str | None = None
    question_resolved: bool | None = Field(default=None, exclude_if=lambda value: value is None)
    answered_question: StoryboardQuestion | None = Field(default=None, exclude_if=lambda value: value is None)
    result_details: list[str] = Field(default_factory=list, exclude_if=lambda value: not value)


class StoryboardFailureEvidence(BaseModel):
    """Persisted failure evidence independent of retry eligibility."""

    stop_reason: str | None
    issues: list[StoryboardUserIssue]
    draft_retained: bool
    shot_count: int | None
    diagnostics: list[str]


class StoryboardHistory(BaseModel):
    """Current question and committed messages in task order."""

    pending_question: StoryboardQuestion | None
    messages: list[StoryboardDialogueMessage]
    tool_calls: list[ChatToolCall]
    failure: StoryboardFailureEvidence | None = Field(default=None, exclude_if=lambda value: value is None)
    failed_suggestion: Literal['regenerate', 'closed'] | None = Field(default=None, exclude_if=lambda value: value is None)
