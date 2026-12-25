"""Preview and commit a directed identity merge within one project."""
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict

from app.schemas.studio.story_splits import ChapterLink
from app.schemas.studio.story_evidence import EvidenceReport
from app.schemas.studio.story_identities import StoryIdentity
from app.schemas.studio.story_relations import StoryRelation


class MergePair(BaseModel):
    model_config = ConfigDict(extra="forbid")
    keep: UUID
    absorb: UUID


class MergeCommand(MergePair):
    request_id: UUID
    basis: str
    choices: dict[str, Literal["keep", "absorb"]]


class MergePreview(BaseModel):
    keep: StoryIdentity
    absorb: StoryIdentity
    previous: list[StoryIdentity]
    evidence: list[EvidenceReport]
    chapters: list[ChapterLink] = []
    conflicts: list[str]
    blockers: list[str]
    relations: list[StoryRelation]
    duplicates: dict[str, str]
    endpoints: dict[str, str]
    same_facts: dict[str, str]
    readings: dict[str, str]
    basis: str = ""


class MergeReceipt(BaseModel):
    request_id: UUID
    result: StoryIdentity
    absorbed: StoryIdentity
    relations: list[StoryRelation]
    duplicates: dict[str, str]
    endpoints: dict[str, str]
