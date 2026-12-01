"""Wire contracts shared by every chat session."""
from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, Field, RootModel

from app.schemas.canvas_assistant import (
    CanvasAssistantCardsRead, CanvasAssistantExchange, CanvasAssistantHistory, CanvasAssistantQueueItem, CanvasAssistantSkillLoad,
)
from app.schemas.interaction import ConversationReset, InteractionEvent, InteractionSnapshot
from app.schemas.media_task import MediaTaskReceipt
from app.schemas.studio.experiment_sessions import ExperimentMessageRead
from app.schemas.studio.lab_chat import ArtifactAnswer, ArtifactQuestion, LabChatSnapshot, LabRecordedMessage


from app.schemas.storyboard_interaction import StoryboardDialogueMessage, StoryboardHistory, StoryboardQuestion


ChatSessionKind = Literal['canvas', 'chat', 'text', 'image', 'video', 'storyboard']


class TrialChatHistory(BaseModel):
    """A page of persistent messages from one single-modality trial."""

    messages: list[ExperimentMessageRead]
    active_turn_ids: list[str] | None = Field(default=None, exclude_if=lambda value: value is None)


class ChatSessionSnapshot(InteractionSnapshot):
    """Common history checkpoint returned when opening a typed chat session."""

    kind: ChatSessionKind
    history: CanvasAssistantHistory | LabChatSnapshot | TrialChatHistory | StoryboardHistory


class ChatTurnReceipt(BaseModel):
    session_id: str
    turn_id: str
    cursor: int = Field(ge=0, description="Subscribe after this cursor to replay the submitted turn.")


class ReplyUpdate(BaseModel):
    text: str
    mode: Literal['append', 'replace']


class ToolUpdate(BaseModel):
    tool_call_id: str
    tool: str
    state: Literal['started', 'paused', 'completed', 'failed', 'unconfirmed']
    active_since: datetime | None = Field(default=None, exclude_if=lambda value: value is None)
    started_at: datetime | None = None
    duration_ms: int | None = Field(default=None, ge=0)
    parameters: dict | None = None
    model_id: str | None = None
    error: str | None = None
    message: ExperimentMessageRead | None = Field(default=None, exclude_if=lambda value: value is None)


class TurnUpdate(BaseModel):
    text: str
    error: str | None
    reason: str | None
    error_code: str | None = None
    message: ExperimentMessageRead | None = None


class TaskUpdate(MediaTaskReceipt):
    tool_call_id: str | None = None
    messages: list[ExperimentMessageRead] | None = None


class ChatMessageEvent(InteractionEvent[ReplyUpdate]):
    category: Literal['message']
    type: Literal['message.updated']
    detail: CanvasAssistantExchange | None = None


class ChatToolEvent(InteractionEvent[ToolUpdate]):
    category: Literal['tool']
    type: Literal['tool.started', 'tool.paused', 'tool.completed', 'tool.failed']
    detail: CanvasAssistantExchange | None = None


class ChatTurnEvent(InteractionEvent[TurnUpdate]):
    category: Literal['turn']
    type: Literal['turn.accepted', 'turn.completed', 'turn.failed', 'turn.stopped']
    detail: CanvasAssistantExchange | None = None


class ChatTaskEvent(InteractionEvent[TaskUpdate]):
    category: Literal['task']
    type: Literal['task.accepted', 'task.progress', 'task.completed', 'task.cancelled', 'task.failed', 'artifact.created']
    detail: None = None


class ChatSceneEvent(InteractionEvent[None]):
    category: Literal['scene']
    detail: CanvasAssistantCardsRead | CanvasAssistantExchange | CanvasAssistantQueueItem | CanvasAssistantSkillLoad | ArtifactQuestion | ArtifactAnswer | LabRecordedMessage | StoryboardQuestion | StoryboardDialogueMessage


class ChatConversationEvent(InteractionEvent[ConversationReset]):
    """Synchronize the replacement of one conversation across its observers."""

    category: Literal['conversation']
    type: Literal['conversation.reset']
    detail: None = None


class ChatEvent(RootModel[Annotated[
    ChatMessageEvent | ChatToolEvent | ChatTurnEvent | ChatTaskEvent | ChatSceneEvent | ChatConversationEvent,
    Field(discriminator='category'),
]]):
    """One JSON event per SSE data frame; category determines the typed payload."""
