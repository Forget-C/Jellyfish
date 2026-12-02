"""Shared HTTP and event identities for interactive sessions."""

from datetime import datetime
from typing import Annotated, Generic, Literal, TypeVar

from fastapi import Header
from pydantic import BaseModel, Field

InteractionRequestHeader = Annotated[str | None, Header(
    alias='Idempotency-Key', min_length=1, max_length=64, pattern=r'^[a-zA-Z0-9_-]+$',
)]
ConversationGenerationHeader = Annotated[int, Header(alias='X-Conversation-Generation', ge=0)]
Payload = TypeVar('Payload')


class InteractionSnapshot(BaseModel):
    """Session identity, available operations and the latest replay cursor."""

    session_id: str
    cursor: int
    capabilities: tuple[str, ...]
    conversation_generation: int | None = Field(None, ge=0, exclude_if=lambda value: value is None)


class ConversationReset(BaseModel):
    """A new conversation at the same bound session address."""

    conversation_generation: int = Field(ge=1)


class InteractionEvent(BaseModel, Generic[Payload]):
    """A committed interaction update with resume and deduplication identities."""

    session_id: str
    turn_id: str | None
    cursor: int
    type: str
    payload: Payload
    occurred_at: datetime | None = None
    target_version: str | None = None
    group_ids: list[str] | None = None
    subject: str | None = None


class ChatToolCall(BaseModel):
    """Public identity and lifecycle of a tool chosen by the main chat model."""

    id: str
    name: str
    state: Literal['started', 'paused', 'completed', 'failed', 'unconfirmed']
    active_since: datetime | None = Field(default=None, exclude_if=lambda value: value is None)
    started_at: datetime | None = Field(default=None, exclude_if=lambda value: value is None)
    duration_ms: int | None = Field(default=None, ge=0, exclude_if=lambda value: value is None)
