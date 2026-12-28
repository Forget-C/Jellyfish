"""从方案位置定位项目故事角色，不接受客户端推测的身份。"""
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field


class CastingPosition(BaseModel, extra="forbid"):
    chapter_id: str = Field(min_length=1, max_length=64)
    plan_id: UUID
    scene_id: str = Field(min_length=1)
    participant_id: str = Field(min_length=1)
    item_id: str | None = None


class CastingChange(CastingPosition):
    action: Literal["candidate", "default"]
    character_id: str = Field(min_length=1, max_length=64)
    character_name: str = Field(min_length=1, max_length=255)
    basis: str = Field(min_length=64, max_length=64)


class CastingCharacter(BaseModel):
    id: str
    name: str


class RoleCasting(BaseModel):
    identity_id: str
    identity_name: str
    role_id: str | None
    stage: str
    candidates: list[CastingCharacter]
    default_id: str | None
    basis: str


class PlanCastingSuggestion(BaseModel):
    """只有适用的明确默认才提供可提交的依据。"""
    scene_id: str
    name: str
    stage: str = ''
    candidates: list[CastingCharacter] = Field(default_factory=list)
    default_id: str | None = None
    basis: str | None = None
    reason: Literal['stage', 'review', 'unlinked', 'invalid', 'candidate', 'empty'] | None = None
