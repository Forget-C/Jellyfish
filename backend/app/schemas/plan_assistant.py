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


class PlanDiscussion(BaseModel):
    model_config = ConfigDict(extra="forbid")

    request_id: UUID
    revision: int = Field(ge=1)
    scene_id: str = Field(min_length=1)
    department: Literal["camera", "art"]
    role_reference: PlanRoleReference | None = Field(None, exclude_if=lambda value: value is None)
    upstream_version: str | None = Field(None, pattern=r"^[a-f0-9]{64}$", exclude_if=lambda value: value is None)
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=16000)]

    @model_validator(mode="after")
    def single_reference(self):
        if self.role_reference and self.upstream_version:
            raise ValueError("本轮只能选择一种引用范围")
        return self


class PlanExchange(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    after_canvas_sequence: int = 0
    command: PlanDiscussion
    label: str
    model_id: str
    reply: str | None
    skills: list[CanvasAssistantSkillUse] | None
