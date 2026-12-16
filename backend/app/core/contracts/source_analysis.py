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


class Passage(BaseModel):
    """模型按原文顺序分段，不自行计算 Unicode 坐标。"""
    model_config = ConfigDict(extra='forbid')
    excerpt: str = Field(min_length=1)
    category: Literal['剧情正文', '剧本结构', '背景设定', '拍摄要求', '连续性说明', '跨集说明', '待定事项', '文档信息']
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
