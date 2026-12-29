"""方案内只读讨论，目标与本次使用的修订一起确认。"""

from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from app.schemas.canvas_assistant_generation import CanvasAssistantSkillUse


class PlanRoleReference(BaseModel, extra="forbid"):
    """位置由正式方案解析，客户端不提交演员、造型正文或文件。"""

    participant_id: str = Field(min_length=1)
    item_id: str = Field(min_length=1)
    details: bool = Field(strict=True)


class BorrowCard(BaseModel, extra="forbid"):
    kind: Literal["card"]
    chapter_id: str = Field(min_length=1)
    canvas_id: str = Field(min_length=1)
    revision: int = Field(ge=0)
    card_id: str = Field(min_length=1)


class BorrowScene(BaseModel, extra="forbid"):
    kind: Literal["scene"]
    chapter_id: str = Field(min_length=1)
    plan_id: UUID
    revision: int = Field(ge=1)
    scene_id: str = Field(min_length=1)


class BorrowExchange(BaseModel, extra="forbid"):
    kind: Literal["exchange"]
    chapter_id: str = Field(min_length=1)
    plan_id: UUID
    request_id: UUID


class PlanDiscussion(BaseModel):
    model_config = ConfigDict(extra="forbid")

    request_id: UUID
    revision: int = Field(ge=1)
    scene_id: str = Field(min_length=1)
    department: Literal["camera", "art"]
    borrow: BorrowCard | BorrowScene | BorrowExchange | None = Field(None, exclude_if=lambda value: value is None)
    role_reference: PlanRoleReference | None = Field(None, exclude_if=lambda value: value is None)
    upstream_version: str | None = Field(None, pattern=r"^[a-f0-9]{64}$", exclude_if=lambda value: value is None)
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=16000)]

    @property
    def has_reference(self) -> bool:
        """显式引用仅供本轮，禁止扩大场次或作为普通问答接续。"""
        return bool(self.borrow or self.role_reference or self.upstream_version)

    @model_validator(mode="after")
    def single_reference(self):
        """一轮只允许点名一种查证范围。"""
        if sum(map(bool, (self.borrow, self.role_reference, self.upstream_version))) > 1:
            raise ValueError("每轮仅可选择一份引用")
        return self


class PlanExchange(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    after_canvas_sequence: int = 0
    command: PlanDiscussion
    label: str
    model_id: str
    reply: str | None
    skills: list[CanvasAssistantSkillUse] | None
