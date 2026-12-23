"""Evidence refers to original project decisions, never derived graph edges."""
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.schemas.studio.story_identities import StoryFact, StoryIdentity
from app.schemas.studio.story_relations import StoryRelation

Subject = Literal["identity", "relation"]


class DecisionRef(BaseModel):
    """Request IDs are unique within a project and decision family."""

    model_config = ConfigDict(extra="forbid", frozen=True)
    kind: Subject
    request_id: UUID


class EvidenceGroup(BaseModel):
    """Every material in a group is necessary for the same stance."""

    stance: Literal["support", "against"]
    sources: list[DecisionRef]


class EvidenceFact(StoryFact):
    """A single value with its original and supplementary groups."""

    scope: str
    groups: list[EvidenceGroup]


class EvidenceReport(BaseModel):
    """Return each original receipt once even if it supports multiple facts."""

    project_id: str
    subject_id: UUID
    items: list[EvidenceFact]
    decisions: list[StoryIdentity | StoryRelation]


class EvidenceWrite(EvidenceGroup):
    """Only explicit original decisions can support or oppose a fact."""

    model_config = ConfigDict(extra="forbid")
    request_id: UUID
    fact_id: UUID
    sources: list[DecisionRef] = Field(min_length=1, max_length=32)

    @field_validator("sources")
    @classmethod
    def unique_sources(cls, refs):
        if len(set(refs)) != len(refs):
            raise ValueError("不能重复引用同一决定")
        return refs
