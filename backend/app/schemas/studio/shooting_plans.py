"""拍摄方案以章节为归属，客户端只提交名称、拍摄顺序与核对依据。"""
from pydantic import BaseModel, ConfigDict, Field

from app.schemas.structured_script import AdoptedScript


class PlanSave(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=128)
    basis_version: str = Field(min_length=64, max_length=64)
    revision: int = Field(ge=0, description="首次创建传 0，更新传上次读取的修订")
    shooting_order: list[str] | None = Field(default=None, description="按计划拍摄顺序排列的场次 ID，省略保留原范围")


class PlanSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    name: str
    revision: int


class PlanRead(PlanSummary):
    chapter_id: str
    basis_version: str
    structured_script: AdoptedScript
    shooting_order: list[str]
