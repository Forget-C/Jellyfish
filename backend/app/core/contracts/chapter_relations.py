"""独立对象关系的模型提交与规范方向记录。"""
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.core.contracts.source_analysis import StateChange


class RelationPeriod(BaseModel):
    """单段连续依据，起点来自主引文，结束原词可另附合读依据。"""
    model_config = ConfigDict(extra='forbid', strict=True)
    change: StateChange
    when: str = Field(pattern=r'\S')
    until: str | None = Field(default=None, pattern=r'\S')


class RelationEvent(BaseModel):
    """以事件原句及动作定位，关系两端均用本次参与者的全章起点。"""
    model_config = ConfigDict(extra='forbid', strict=True)
    start: int = Field(ge=0)
    excerpt: str = Field(pattern=r'\S')
    action: str = Field(pattern=r'\S')
    source_start: int = Field(ge=0)
    target_start: int = Field(ge=0)


class JointSource(BaseModel):
    """与主引文合读的必要原句，结束位置由原文长度确定。"""
    model_config = ConfigDict(extra='forbid', strict=True)
    start: int = Field(ge=0)
    excerpt: str = Field(pattern=r'\S')


class RelationClaim(BaseModel):
    """模型只能引用当前章节身份和原文，不接受自报的核验结论。"""
    model_config = ConfigDict(extra='forbid', strict=True)
    code: str
    source: str
    target: str
    basis: Literal['story', 'address', 'uncertain', 'frame'] | None = None
    reverse: bool = False
    start: int = Field(ge=0)
    excerpt: str = Field(pattern=r'\S')
    scope: str = Field(pattern=r'\S')
    restriction: str = ''
    qualifiers: dict[str, str] = Field(default_factory=dict)
    period: RelationPeriod | None = None
    joint_sources: list[JointSource] | None = Field(default=None, min_length=1)
    event_links: list[RelationEvent] | None = Field(default=None, min_length=1)
