"""与章节正文分开维护的原意解释。"""
import json
from hashlib import sha256
from typing import Literal
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.core import story_attributes


SOURCE_POLICY_VERSION = 2
PRONOUNS = '我 你 您 他 她 它 他们 她们 它们 我们 你们 咱 咱们 自己 我自己 你自己 他自己 她自己 它自己 自身 本人 对方 彼此 大家 谁 人家'.split()


class SourceExplanation(BaseModel):
    """空摘录表示全章解释；版本匹配后才可被任务采用。"""
    model_config = ConfigDict(extra='forbid')
    policy_version: int | None = Field(default=None, ge=1, exclude_if=lambda value: value is None)
    kind: Literal['explanation', 'normal'] = 'explanation'
    id: str = Field(min_length=1, max_length=64)
    excerpt: str = ''
    start: int | None = Field(default=None, ge=0, exclude_if=lambda value: value is None)
    end: int | None = Field(default=None, ge=0, exclude_if=lambda value: value is None)
    text: str = Field(min_length=1, max_length=10000)
    source_version: str = Field(pattern=r'^(?:[0-9a-f]{64})?$')


SourceMarker = Literal['场号', '镜号', '场数统计', '时长估算', '明示拍法', '拍摄约束']
SourceUse = Literal['故事身份', '场次划分', '对象提取', '分镜设计', '连续性', '剧情事实']


class SourceClassification(BaseModel):
    """按 Unicode 字符定位的人工用途决定。相交片段可分别分类。"""
    model_config = ConfigDict(extra='forbid')
    id: str = Field(min_length=1, max_length=64)
    start: int = Field(ge=0)
    end: int = Field(gt=0)
    excerpt: str = Field(min_length=1)
    needs_review: bool = Field(default=False, exclude_if=lambda value: not value)
    category: Literal['剧情正文', '剧本结构', '背景设定', '拍摄要求', '连续性说明', '跨集说明', '待定事项', '文档信息']
    marker: SourceMarker | None = Field(default=None, exclude_if=lambda value: value is None)
    scope: str | None = Field(default=None, min_length=1, max_length=1000, exclude_if=lambda value: value is None)
    keep: list[SourceUse] = []
    exclude: list[SourceUse] = []
    question: str | None = Field(default=None, max_length=1000, exclude_if=lambda value: value is None)

    @model_validator(mode='after')
    def validate_marker(self):
        """场记引用的镜号不能成为原稿镜头。"""
        if self.marker:
            expected = '剧本结构' if self.marker in ('场号', '镜号', '场数统计') else '拍摄要求'
            if self.category != expected:
                raise ValueError('原稿标记与内容类别不符')
        return self


class SourceAlias(BaseModel):
    """明确标为稳定称谓的原文位置，使用条件由创作者说明。"""
    model_config = ConfigDict(extra='forbid')
    start: int = Field(ge=0)
    end: int = Field(gt=0)
    excerpt: str = Field(min_length=1)
    needs_review: bool = Field(default=False, exclude_if=lambda value: not value)
    conditions: str = Field(default='', exclude_if=lambda value: not value)


class ReferenceEvidence(BaseModel):
    """按 Unicode 字符定位，保留改稿前的原始表达。"""
    model_config = ConfigDict(extra='forbid')
    start: int = Field(ge=0)
    end: int = Field(gt=0)
    excerpt: str = Field(min_length=1)
    needs_review: bool = Field(default=False, exclude_if=lambda value: not value)


class SourceReference(ReferenceEvidence):
    """未指定 targets 时沿用所属身份；空列表表示不指定任何身份。"""
    targets: list[str] | None = Field(default=None, exclude_if=lambda value: value is None)
    excluded: list[str] = Field(default_factory=list, exclude_if=lambda value: not value)
    origin: Literal['人工决定', '原文明示', '模型推断'] = Field(default='人工决定', exclude_if=lambda v: v == '人工决定')
    certainty: Literal['已确定', '有倾向', '多候选', '未知', '有意留白'] = Field(default='已确定', exclude_if=lambda v: v == '已确定')
    scope: Literal['成员', '群体本身', '部分成员未知'] = Field(default='成员', exclude_if=lambda v: v == '成员')
    concealed: bool = Field(default=False, exclude_if=lambda v: not v)
    reason: str = Field(default='', max_length=1000, exclude_if=lambda value: not value)
    evidence: list[ReferenceEvidence] = Field(default_factory=list, exclude_if=lambda value: not value)


class SourceIdentity(BaseModel):
    """人工建立的故事身份，名称与建立时的原文提及分别保存。"""
    model_config = ConfigDict(extra="forbid", json_schema_mode_override="validation")
    id: str = Field(min_length=1, max_length=64)
    name: str = Field(min_length=1)
    mentioned_only: bool
    source: Literal['manual']
    attributes: dict[str, str | list[str] | None] = Field(default_factory=dict, exclude_if=lambda v: not v)
    references: list[SourceReference] = Field(default_factory=list, exclude_if=lambda value: not value)
    aliases: list[SourceAlias] = Field(default_factory=list, exclude_if=lambda value: not value)
    start: int = Field(ge=0)
    end: int = Field(gt=0)
    excerpt: str = Field(min_length=1)
    needs_review: bool = Field(default=False, exclude_if=lambda value: not value)

    @field_validator('attributes')
    @classmethod
    def validate_attributes(cls, value, info):
        """历史身份可以没有属性。显式提交时必须指定主类型，null 表示待定。"""
        for key in ('display_name', 'aliases'):
            if key in value:
                raise ValueError(f'{key}: 请使用章节名称或带出处的称谓')
        result = story_attributes.validate(dict(value, display_name=info.data.get('name', '')))
        if result.errors:
            raise ValueError(', '.join(f'{key}: {issue}' for key, issue in result.errors.items()))
        return value


def chapter_basis_version(text: str, items: list[dict] | None, title: str, condensed: str,
                          understanding: dict | None, decisions: list[dict] | None) -> str:
    """包含待复核条目的编辑基线，用于避免并发覆盖。"""
    return sha256(json.dumps([text, items or [], title, condensed, understanding, decisions or []], ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode()).hexdigest()
