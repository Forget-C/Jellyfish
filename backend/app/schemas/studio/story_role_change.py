"""Explicit assignment of project stage material."""
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict

from app.schemas.studio.story_evidence import EvidenceReport
from app.schemas.studio.story_identities import RoleNote, ShortText, StoryIdentity


class RolePlan(BaseModel):
    model_config = ConfigDict(extra="forbid")
    owner: UUID
    role: UUID
    action: Literal["split", "merge", "move"]
    target: UUID | None = None


class RoleItem(RoleNote):
    options: list[str]
    support: EvidenceReport | None = None


class RolePreview(BaseModel):
    owner: StoryIdentity
    destination: StoryIdentity | None
    items: list[RoleItem]
    basis: str = ""


class RoleCommand(RolePlan):
    request_id: UUID
    basis: str
    choices: dict[str, str]
    name: ShortText | None = None
    stage: ShortText | None = None
    evidence: ShortText | None = None


class RoleReceipt(BaseModel):
    request_id: UUID
    owner: StoryIdentity
    destination: StoryIdentity | None
