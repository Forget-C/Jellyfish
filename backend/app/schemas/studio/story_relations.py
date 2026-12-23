"""Confirmed project kinship settings and direct reads."""
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from app.core.story_relations import relations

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
    names: dict[str, str]
    status: Literal["complete", "no_match", "more", "limited"]
    basis: str
    next_cursor: str | None = None


class DirectQuery(BaseModel):
    """Filters are conjunctive, with direction relative to identity."""

    model_config = ConfigDict(extra="forbid")
    identity: UUID
    cursor: str | None = Field(default=None, pattern=r"^[1-9][0-9]{0,3}-[0-9a-f]{64}$")
    peer: UUID | None = None
    category: Text | None = None
    semantic: Text | None = None
    direction: Literal["both", "forward", "reverse"] = "both"
    limit: int = Field(default=20, strict=True, ge=1, le=20)
    scan_limit: int = Field(default=1000, strict=True, ge=1, le=1000)

    @model_validator(mode="after")
    def declared_filters(self):
        catalog = relations()
        if self.category and self.category not in {item.category for item in catalog.values()}:
            raise ValueError("未知关系类型")
        if self.semantic and self.semantic not in catalog:
            raise ValueError("未知关系含义")
        return self
