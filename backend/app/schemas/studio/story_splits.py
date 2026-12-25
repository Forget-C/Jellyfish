"""A split assigns each fact, role and incident endpoint exactly once."""
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StrictInt, model_validator

from app.schemas.studio.story_evidence import EvidenceFact
from app.schemas.studio.story_identities import StoryIdentity
from app.schemas.studio.story_relations import StoryRelation, Text


class SplitTarget(BaseModel):
    model_config = ConfigDict(extra="forbid")
    identity_id: UUID


class SplitCommand(SplitTarget):
    """Indices address the ordered names, including the one retaining the original number."""

    request_id: UUID
    basis: str
    names: list[Text] = Field(min_length=2)
    retain: StrictInt
    assignments: dict[str, StrictInt | None]

    @model_validator(mode="after")
    def check_indices(self):
        for index in [self.retain, *self.assignments.values()]:
            if index is not None and not 0 <= index < len(self.names):
                raise ValueError("未知的身份序号")
        return self


class SplitLink(BaseModel):
    before: StoryRelation
    facts: list[EvidenceFact]
    reading: str
    peer: str
    paused: bool


class ChapterLink(BaseModel):
    """按正式保存版本逐项核对关联，避免在项目回执中复制章稿。"""
    id: str
    index: int
    target: str
    history_id: int
    roles: list[str]


class SplitPreview(BaseModel):
    original: StoryIdentity
    facts: list[EvidenceFact]
    chapters: list[ChapterLink] = []
    links: list[SplitLink]
    redirects: list[str]
    basis: str


class SplitReceipt(BaseModel):
    """Unassigned items stay in this snapshot outside the current formal graph."""

    project_id: str
    request_id: UUID
    plan: SplitPreview
    results: list[StoryIdentity]
    relations: list[StoryRelation]
    assignments: dict[str, str | None]
