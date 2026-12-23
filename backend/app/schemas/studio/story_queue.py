"""Review targets retain the original subject, evidence and decision identifiers."""
from typing import Literal

from pydantic import BaseModel

from app.schemas.studio.story_identities import StoryIdentity
from app.schemas.studio.story_relations import StoryRelation
from app.schemas.studio.story_splits import SplitPreview


class StoryConcern(BaseModel):
    """One current fact may have several reasons to review it."""

    id: str
    reasons: list[Literal["identity", "duplicate", "dispute", "unsupported", "stage", "ownership", "split", "defer"]]
    identity: StoryIdentity
    peer: StoryIdentity | None = None
    relation: StoryRelation | None = None
    fact_id: str | None = None
    role_id: str | None = None
    note_index: int | None = None
    split: SplitPreview | None = None
    unassigned: list[str] | None = None
