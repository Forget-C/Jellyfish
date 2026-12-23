"""独立对象关系的模型提交与规范方向记录。"""
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.core.contracts.source_analysis import StateChange


class RelationPeriod(BaseModel):
    """单段连续依据，时间原词须来自同一引文。"""
    model_config = ConfigDict(extra='forbid', strict=True)
    change: StateChange
    when: str = Field(pattern=r'\S')
    until: str | None = Field(default=None, pattern=r'\S')


class RelationClaim(BaseModel):
    """模型只能引用当前章节身份和原文，不接受自报的核验结论。"""
    model_config = ConfigDict(extra='forbid', strict=True)
    code: str
    source: str
    target: str
    basis: Literal['story', 'address', 'uncertain'] | None = None
    reverse: bool = False
    start: int = Field(ge=0)
    excerpt: str = Field(pattern=r'\S')
    scope: str = Field(pattern=r'\S')
    restriction: str = ''
    qualifiers: dict[str, str] = Field(default_factory=dict)
    period: RelationPeriod | None = None
