"""章节联动的公开请求与响应。"""
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator


class ChapterRolePreview(BaseModel):
    """版本和所属角色均由正式资料确定，客户端只确认已经看过的建议。"""
    revision: int
    local_id: str
    project_role_id: str | None
    traits: list[str]
    links: list[str]


class AdditionalSource(BaseModel):
    """只能选择其他章已展示的正式建议。"""
    model_config = ConfigDict(extra='forbid')
    chapter_id: str = Field(min_length=1, max_length=64)
    token: str = Field(pattern='^[0-9a-f]{64}$')


class SuggestionChoice(BaseModel):
    """只能处理刚核对过的具体建议。"""
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    token: str = Field(pattern='^[0-9a-f]{64}$')
    expected_basis_version: str | None = Field(None, pattern='^[0-9a-f]{64}$')
    action: Literal['追加出处', '采用属性', '新建故事角色', '更新故事角色', '采用关系', '采用称谓', '仅保留本章', '暂缓', '拒绝本次', '明确排除', '修订决定']
    reason: str = Field(min_length=1, max_length=255)
    additional: list[AdditionalSource] = Field(default_factory=list, max_length=31)
    grouping: Literal['各章独立支持', '各章须合读'] | None = None


class ProjectDifference(BaseModel):
    """一项核对只针对一个具体值及其出处和使用范围。"""
    token: str = ''
    decision: str = ''
    decision_reason: str = ''
    project_id: str = ""
    chapter_id: str = ""
    chapter_index: int = 0
    kind: Literal['新增', '补充', '修正', '关联', '追加出处', '冲突', '一致']
    owner: str
    target: str
    role: ChapterRolePreview | None = None
    fact_id: str = ''
    relation_id: str = ''
    relation_decision: str = ''
    peer_id: str = ''
    semantic: str = ''
    name: str
    field: str
    before: list[str]
    value: str
    start: int
    excerpt: str
    conditions: dict[str, str] = {}
    sentence: str = ''
    support: list[str] = []
    against: list[str] = []
    reason: str
    impact: str


class IdentityValue(BaseModel):
    """按原文位置区分条件不同的称谓。"""
    field: str
    value: str
    start: int
    excerpt: str
    conditions: dict[str, str] = {}


class IdentityProposal(BaseModel):
    """姓名、类型及其必填项随身份建立，其他值需逐项选择。"""
    token: str
    owner: str
    name: str
    kind: str | None
    category: str | None
    start: int
    excerpt: str
    options: list[IdentityValue]

    @property
    def id(self):
        """新身份预览时用令牌代替尚未分配的项目编号。"""
        return self.token

    @property
    def attributes(self):
        """关系两端的最低辨认资料。"""
        return dict(kind=self.kind, display_name=self.name)


class CreateIdentity(BaseModel):
    """只提交本次预览中的序号，不能附加未经核对的属性。"""
    model_config = ConfigDict(extra='forbid')
    token: str = Field(pattern='^[0-9a-f]{64}$')
    selected: list[int] = Field(max_length=255, strict=True)


class DependentProposal(BaseModel):
    """仅列出至少依赖一个新身份的可选项。"""
    token: str
    action: Literal['新建故事角色', '采用关系']
    requires: list[str]
    owner: str
    peer: str = ''
    role_id: str = ''
    semantic: str = ''
    label: str
    start: int
    excerpt: str
    conditions: dict[str, str]


class IdentityGroup(BaseModel):
    """一组主动勾选的身份、属性及关联资料。"""
    model_config = ConfigDict(extra='forbid')
    identities: list[CreateIdentity] = Field(min_length=1, max_length=10)
    dependent: list[str] = Field(max_length=255)


class ProjectUpdates(BaseModel):
    """每个新建组或单项建议独立生效。"""
    model_config = ConfigDict(extra='forbid')
    request_id: UUID
    groups: list[IdentityGroup | SuggestionChoice] = Field(min_length=1, max_length=32)

    @field_validator('groups')
    @classmethod
    def independent_groups(cls, groups):
        """只接受本章独立称谓和不重叠的新建组，不借批量入口提交跨章决定。"""
        tokens = set()
        for group in groups:
            if isinstance(group, IdentityGroup):
                keys = [item.token for item in group.identities] + group.dependent
            else:
                if group.action != '采用称谓' or group.additional or not group.expected_basis_version:
                    raise ValueError('请核对本章独立称谓及对应章稿版本')
                keys = [group.token]
            if len(set(keys)) != len(keys) or tokens.intersection(keys):
                raise ValueError('重复选择项目更新')
            tokens.update(keys)
        return groups


class UpdateResult(BaseModel):
    """按提交顺序返回，不将建议正文复制进回执。"""
    applied: bool
    created: dict[str, str] = {}
    reason: str = ''


class UpdateReceipt(BaseModel):
    """原请求对应的章史和当前正式版分列。"""
    request_id: str
    results: list[UpdateResult]
    history_id: int
    current_history_id: int
    current_matches: dict[str, str]
