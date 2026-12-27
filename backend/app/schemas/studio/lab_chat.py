"""Commands and snapshot served by the laboratory chat profile."""
from typing import Literal

from pydantic import BaseModel, Field

from app.schemas.interaction import ChatToolCall, InteractionSnapshot
from app.schemas.studio.experiment_sessions import ExperimentMessageRead


class LabModels(BaseModel):
    text: str | None = None
    image: str | None = None
    video: str | None = None


class LabOperationLink(BaseModel):
    """明确指定同稿接续或独立重做。服务端重新核实原轮次与执行资格。"""

    turn_id: str = Field(min_length=1, max_length=64, pattern=r'^[a-zA-Z0-9_-]+$')
    intent: Literal['continue', 'redo']


class LabChatCommand(BaseModel):
    request_id: str = Field(min_length=1, max_length=64, pattern=r'^[a-zA-Z0-9_-]+$')
    text: str = Field(min_length=1)
    file_ids: list[str] = Field(default_factory=list)
    operation_link: LabOperationLink | None = Field(default=None, exclude_if=lambda value: value is None)


class ArtifactOption(BaseModel):
    task_id: str
    file_id: str
    modality: Literal['image', 'video']
    name: str
    prompt: str
    sequence: int
    ordinal: int


class ArtifactQuestion(BaseModel):
    id: str
    options: list[ArtifactOption]


class ArtifactAnswer(BaseModel):
    question_id: str
    file_id: str


class LabChatSnapshot(InteractionSnapshot):
    active_turn: str | None
    models: LabModels
    messages: list[ExperimentMessageRead]
    tool_calls: dict[str, list[ChatToolCall]] = Field(default_factory=dict)
    partial_reply: str = ''
    question: ArtifactQuestion | None = None


class LabRecordedMessage(BaseModel):
    """A standalone message saved while a laboratory turn is active."""

    message: ExperimentMessageRead
