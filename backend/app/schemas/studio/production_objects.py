"""制作对象的来源和剧本位置。参与方式按位置覆盖，动作沿用剧本快照。"""
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


ProductionMode = Literal["present", "voice", "hidden", "media", "memory", "imagined", "reflection"]


class ManualObject(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    id: UUID
    name: str = Field(min_length=1, max_length=128)
    scene_id: str = Field(pattern=r"\S")
    mode: ProductionMode


class ParticipantArrangement(BaseModel):
    """位置、状态、媒介物件与参与方式仅限本次，单独制作适用于同一场内参与者的全部出现。"""
    model_config = ConfigDict(extra="forbid")
    scene_id: str
    participant_id: str
    item_id: str | None = None
    position: str = Field(max_length=128, description="留空沿用剧本位置")
    state: str = Field(max_length=500)
    separate: bool
    modes: list[ProductionMode] | None = Field(None, description="未指定时沿用剧本参与方式")
    separate_medium: bool = False


class ProductionUse(BaseModel):
    position: str = ""
    state: str = ""
    modes: list[ProductionMode] | None = Field(None, description="未指定时沿用剧本参与方式")
    separate_medium: bool = False
    medium_id: str | None = None
    separate: bool = False
    scene_id: str
    item_id: str | None = None
    participant_id: str | None = None
    manual_mode: ProductionMode | None = None


class ProductionObject(BaseModel):
    id: str
    name: str
    source: Literal["identity", "script", "location", "prop", "manual"]
    source_id: str
    uses: list[ProductionUse]
