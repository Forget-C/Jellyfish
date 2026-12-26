"""拍摄方案以章节为归属，导演决定独立于正式剧本。"""
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.studio.production_objects import ManualObject, ProductionObject
from app.schemas.structured_script import AdoptedScript


class PlanDirection(BaseModel):
    """方案采用的整体阐述与按场次或剧情条目 ID 定位的局部决定。"""
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    statement: str = ""
    decisions: dict[str, Annotated[str, Field(min_length=1)]] = Field(default_factory=dict)


class PlanSave(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    add_object: ManualObject | None = None
    direction: PlanDirection | None = Field(default=None, description="明确采用时提交完整决定，省略保留原值")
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
    production_objects: list[ProductionObject] = Field(default_factory=list)
    shooting_order: list[str]
    direction: PlanDirection | None
