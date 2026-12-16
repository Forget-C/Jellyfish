"""整章原文分析只接受逐字引文，由服务端还原位置。"""
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.source_explanations import SourceClassification, SourceMarker, SourceUse


class AnalysisInput(BaseModel):
    """任务受理时固定的章节内容。"""
    raw_text: str
    explanations: list[dict]
    classifications: list[dict]
    identities: list[dict]
    decisions: list[dict]


class EventParticipant(BaseModel):
    """角色按本次事件记录，无须制作对象。"""
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    role: str = Field(min_length=1)
    name: str = Field(min_length=1)


class CharacterBelief(BaseModel):
    """角色认知允许与故事事实相悖。"""
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    character: str = Field(min_length=1)
    belief: str = Field(min_length=1)


class StoryEvent(BaseModel):
    """事件发生范围与原文位置独立，梦境中的动作仅在梦中成立。"""
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    action: str = Field(min_length=1)
    nature: Literal['实际发生', '计划', '假设', '否定', '回顾', '待定']
    story_time: str = Field(min_length=1)
    layer: Literal['现实', '回忆', '梦境', '转述', '待定']
    participants: list[EventParticipant] = []
    beliefs: list[CharacterBelief] = []
    restriction: str | None = Field(default=None, min_length=1)
    audience: str = Field(min_length=1)


class LocatedEvent(StoryEvent):
    """原文分段为事件及其参与者提供共同出处。"""
    model_config = ConfigDict(str_strip_whitespace=False)
    start: int
    end: int
    excerpt: str
    is_fact: bool


class Passage(BaseModel):
    """模型按原文顺序分段，不自行计算 Unicode 坐标。"""
    model_config = ConfigDict(extra='forbid')
    excerpt: str = Field(min_length=1)
    category: Literal['剧情正文', '剧本结构', '背景设定', '拍摄要求', '连续性说明', '跨集说明', '待定事项', '文档信息']
    events: list[StoryEvent] = []
    marker: SourceMarker | None = None
    scope: str | None = Field(default=None, min_length=1, max_length=1000)
    keep: list[SourceUse] = []
    question: str | None = None


class Reading(BaseModel):
    """主 Agent 的完整返回。"""
    model_config = ConfigDict(extra='forbid')
    classifications: list[Passage] = Field(min_length=1)


class AnalysisResult(BaseModel):
    """可按原文位置逐处核对的自动分类。"""
    classifications: list[SourceClassification]
    events: list[LocatedEvent] = []
