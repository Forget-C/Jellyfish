"""Review an inverse operation without accepting any client-supplied original data."""
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.studio.story_identities import StoryIdentity
from app.schemas.studio.story_relations import StoryRelation


class UndoEntry(BaseModel):
    change_id: UUID
    title: str


class UndoItem(BaseModel):
    """A linked decision set is selectable only as a whole."""

    id: UUID
    status: Literal["ready", "choice", "blocked"]
    reason: str
    originals: list[StoryRelation]
    current: list[StoryRelation]
    identities: list[StoryIdentity]
    results: list[StoryIdentity]


class UndoPreview(UndoEntry):
    items: list[UndoItem]
    basis: str


class UndoCommand(BaseModel):
    model_config = ConfigDict(extra="forbid")
    change_id: UUID
    request_id: UUID
    basis: str
    selected: list[UUID] = Field(min_length=1, max_length=30)


class UndoReceipt(UndoCommand):
    project_id: str
    retained: list[UUID]
