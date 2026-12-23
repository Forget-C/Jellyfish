"""仅限新建草稿的单次候选生成。"""
from pydantic import BaseModel, ConfigDict, Field


class IdeaInput(BaseModel):
    """只传本章内容，不传项目、任务标识或授权配置。"""
    model_config = ConfigDict(extra="forbid")
    idea: str = Field(pattern=r"\S")
    draft: str
    suggestion: str = ""


class IdeaRequest(IdeaInput):
    """按新建稿和请求标识核对同一次提交。"""
    retry_of_task_id: str | None = Field(None, min_length=1, max_length=64, description="显式按原输入重试失败任务")
    project_id: str = Field(min_length=1, max_length=64)
    draft_id: str = Field(min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")
    request_id: str = Field(min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")


class IdeaCandidate(BaseModel):
    """未经作者采用的完整候选。"""
    model_config = ConfigDict(extra="forbid")
    candidate: str = Field(pattern=r"\S")
