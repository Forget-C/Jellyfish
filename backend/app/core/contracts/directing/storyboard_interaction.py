"""Task-bound storyboard decisions shared by transport and execution."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.core.contracts.directing.common import Contract, Identity, Text


class SceneContinuity(Contract):
    """由创作者核实的前场状态。未选前场时只能使用显式补充的说明。"""

    scene_id: Identity
    task_id: Identity | None = None
    text: Text = Field(max_length=2000)


class StoryboardDecisionCard(BaseModel):
    """One decision on a concrete draft revision and its affected scope."""

    id: str
    draft_revision: str
    question: str
    impact: str
    suggestion: str
    shot_ids: list[str]
    evidence: str = Field(default='', exclude_if=lambda value: not value)
    alternatives: list[str] = Field(default_factory=list, exclude_if=lambda value: not value)


class StoryboardQuestion(StoryboardDecisionCard):
    """同一修订中可独立提交的其他取舍。"""

    independent: list[StoryboardDecisionCard] = Field(default_factory=list, max_length=7, exclude_if=lambda value: not value)


class StoryboardDecisionAnswer(BaseModel):
    """A task-bound decision on the proposed handling."""

    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)

    question_id: str = Field(min_length=1, max_length=64)
    draft_revision: str = Field(min_length=1, max_length=64)
    action: Literal['agree', 'reject', 'opinion']
    opinion: str | None = Field(default=None, min_length=1, max_length=16000)
    feedback_id: Identity | None = None
    alternative: int | None = Field(default=None, ge=0, strict=True, exclude_if=lambda value: value is None)

    @model_validator(mode='after')
    def check_opinion(self):
        """Require authored text only for the opinion action."""
        if (self.action == 'opinion') != (self.opinion is not None):
            raise ValueError('opinion is required only for the opinion action')
        if self.alternative is not None and self.action != 'agree':
            raise ValueError('only agreement can select an alternative')
        return self


class StoryboardAnswer(StoryboardDecisionAnswer):
    """与所见问题集合一起核对，全部受理或全部拒绝。"""

    independent: list[StoryboardDecisionAnswer] = Field(default_factory=list, max_length=7, exclude_if=lambda value: not value)
