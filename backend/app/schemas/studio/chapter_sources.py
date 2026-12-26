"""章节联动的公开请求与响应。"""

from pydantic import BaseModel, ConfigDict, Field


class DeletionChoice(BaseModel):
    """只接受当前预览内明确选择的事实。"""
    model_config = ConfigDict(extra='forbid')
    token: str = Field(pattern=r'^[a-f0-9]{64}$')
    settings: list[str]


class DeletionImpact(BaseModel):
    """一个实际引用了本章的事实或限定。"""
    id: str
    subject: str
    field: str
    value: str
    scope: str
    effect: str


class DeletionPreview(BaseModel):
    """提交时重新核对章稿及受影响的依据组。"""
    token: str
    items: list[DeletionImpact]


class OutlineMatch(BaseModel):
    """仅返回命中的具体判断，不附带整章转述或全文。"""
    id: str
    index: int
    title: str
    name: str
    revision: int
    sources: dict
