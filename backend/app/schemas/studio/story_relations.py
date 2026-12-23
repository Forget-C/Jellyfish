"""Confirmed project kinship settings and direct reads."""
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=255)]


class Kinship(BaseModel):
    """An explicit setting is required independently of the original term."""

    model_config = ConfigDict(extra="forbid")
    source_id: UUID
    target_id: UUID
    semantic: Literal["older_sibling", "parent", "sibling", "spouse", "relative", "unspecified_kin"]
    term: Text | None = None
    kinship_type: Text | None = None
    scope: Text
    evidence: Text
    confirmed_setting: bool = Field(strict=True)
    request_id: UUID


class RelationWrite(Kinship):
    """Create a relation or edit a specific revision."""

    relation_id: UUID | None = None
    expected_revision: int = Field(strict=True, ge=0)


class StoryRelation(Kinship):
    """One independent creator decision supports this relation and its qualifiers."""

    project_id: str
    id: UUID
    revision: int
    category: Literal["kinship"] = "kinship"
    symmetric: bool


class DirectRelations(BaseModel):
    """Current facts visible from this identity."""

    items: list[StoryRelation]
    roles: dict[str, list[str]]
