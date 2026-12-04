"""Task-bound storyboard decisions shared by transport and execution."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.core.contracts.directing.common import Identity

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
    feedback_id: Identity | None = None

    @model_validator(mode='after')
    def check_opinion(self):
        """Require authored text only for the opinion action."""
        if (self.action == 'opinion') != (self.opinion is not None):
            raise ValueError('opinion is required only for the opinion action')
        return self
