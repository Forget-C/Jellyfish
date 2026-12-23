"""Explicit scope edits and unlinks of existing project relations."""
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.schemas.studio.story_evidence import EvidenceFact
from app.schemas.studio.story_relations import StoryRelation, Text


class RelationEdit(BaseModel):
    """One relation decision and all its qualifying facts move together."""

    model_config = ConfigDict(extra="forbid")
    relation_id: UUID
    unlink: bool = Field(default=False, strict=True)
    scope: Text | None = None

    @model_validator(mode="after")
    def exactly_one_action(self):
        if self.unlink == (self.scope is not None):
            raise ValueError("请选择修订范围或解除关联")
        return self


class StoryProposal(BaseModel):
    """The list itself is the complete authorized selection."""

    model_config = ConfigDict(extra="forbid")
    items: list[RelationEdit] = Field(min_length=1, max_length=30)

    @model_validator(mode="after")
    def distinct_items(self):
        if len({item.relation_id for item in self.items}) != len(self.items):
            raise ValueError("同一关系不能重复选择")
        return self


class StoryCommit(StoryProposal):
    """Return the complete preview basis, even for a single relation."""

    request_id: UUID
    basis: dict[str, str]


class RelationImpact(BaseModel):
    """Immutable sources remain available for earlier decisions."""

    before: StoryRelation
    after: RelationEdit
    facts: list[EvidenceFact]
    endpoints: dict[str, str]


class StoryPreview(BaseModel):
    """Item fingerprints include the complete selection to prevent partial submission."""

    items: list[RelationImpact]
    basis: dict[str, str]


class StoryChangeReceipt(BaseModel):
    """The original and resulting decisions in selection order."""

    project_id: str
    request_id: UUID
    originals: list[StoryRelation]
    results: list[StoryRelation]
