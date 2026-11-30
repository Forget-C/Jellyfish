"""Public question and dialogue for one interactive storyboard task."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.schemas.interaction import ChatToolCall


class StoryboardQuestion(BaseModel):
    """One decision on a concrete draft revision and its affected scope."""

    id: str
    draft_revision: str
    question: str
    impact: str
    suggestion: str
    shot_ids: list[str]


class StoryboardAnswer(BaseModel):
    """A task-bound decision on the proposed handling."""

    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)

    question_id: str = Field(min_length=1, max_length=64)
    draft_revision: str = Field(min_length=1, max_length=64)
    action: Literal['agree', 'reject', 'opinion']
    opinion: str | None = Field(default=None, min_length=1, max_length=16000)

    @model_validator(mode='after')
    def check_opinion(self):
        """Require authored text only for the opinion action."""
        if (self.action == 'opinion') != (self.opinion is not None):
            raise ValueError('opinion is required only for the opinion action')
        return self


class StoryboardDialogueMessage(BaseModel):
    """One committed result or creator decision displayed in a chat bubble."""

    id: str
    role: Literal['user', 'assistant']
    text: str
    question_id: str | None = None
    answered_question: StoryboardQuestion | None = Field(default=None, exclude_if=lambda value: value is None)


class StoryboardHistory(BaseModel):
    """Current question and committed messages in task order."""

    pending_question: StoryboardQuestion | None
    messages: list[StoryboardDialogueMessage]
    tool_calls: list[ChatToolCall]
