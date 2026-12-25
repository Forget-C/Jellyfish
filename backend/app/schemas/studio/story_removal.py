"""Preview and retire an independent project identity."""
from uuid import UUID

from pydantic import BaseModel, ConfigDict

from app.schemas.studio.story_evidence import EvidenceReport
from app.schemas.studio.story_identities import StoryIdentity
from app.schemas.studio.story_splits import ChapterLink
from app.schemas.studio.story_relations import StoryRelation


class RemovalTarget(BaseModel):
    model_config = ConfigDict(extra="forbid")
    identity_id: UUID


class RemovalCommand(RemovalTarget):
    request_id: UUID
    basis: str


class RemovalPreview(BaseModel):
    identity: StoryIdentity
    evidence: EvidenceReport
    relations: list[StoryRelation]
    endpoints: dict[str, str]
    previous: list[StoryIdentity]
    chapters: list[ChapterLink] = []
    blockers: list[str]
    basis: str = ""


class RemovalReceipt(BaseModel):
    request_id: UUID
    result: StoryIdentity
