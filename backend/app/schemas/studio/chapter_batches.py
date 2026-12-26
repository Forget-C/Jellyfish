"""章节联动的公开请求与响应。"""
from uuid import UUID

from pydantic import BaseModel, Field

from app.core.contracts.task import TaskStatus


class ImpactScope(BaseModel):
    """仅返回选章所需的正式内容摘要和当前额度，执行时仍需重新核实。"""
    instance: str | None
    executable: bool
    characters: int
    identities: int
    decisions: int
    links: int
    limits: dict[str, dict[str, int]]


class ChapterImpact(BaseModel):
    """对应正式版本里一条可单独核对的身份或阶段。"""
    chapter_id: str
    index: int
    title: str
    history_id: int
    owner: str
    project_identity_id: str | None = None
    target: str
    name: str
    original: str
    current: str
    question: str
    adopted: bool
    excerpt: str
    start: int | None
    source_version: str
    scope: ImpactScope


class BatchUsage(BaseModel):
    """用量中的估算 Token 单列。没有定价和账单时不推算费用。"""
    used: dict[str, float]
    pending: dict[str, float]
    remaining: dict[str, float]
    estimated: dict[str, int]


class BatchRequest(BaseModel, extra='forbid'):
    """所选影响项只用于与最新正式依据比对，不接受外部传入正文。"""
    request_id: UUID
    questions: list[ChapterImpact] = Field(min_length=1)


class BatchChapter(BaseModel):
    """选中问题对应的只读成果，其他身份不随批次展示。"""
    batch_id: str
    task_id: str
    questions: list[ChapterImpact]
    status: TaskStatus
    progress: int | None
    stage: str
    findings: list[str]
    unresolved: list[str]
    chapter_usage: BatchUsage
    batch_usage: BatchUsage
    stop: str
    revision: int
    failure: str
    retryable: bool
    saved: bool = False
    draft_id: str | None = None
    basis_version: str | None = None


class BatchRetry(BaseModel, extra='forbid'):
    """失败任务本身标识唯一重试意图，重试再次失败时须明确选中新任务。"""
    task_id: str = Field(min_length=1)


class BatchControl(BaseModel, extra='forbid'):
    """提交看到的任务版本，避免旧窗口撤销后来的停止操作。"""
    batch_id: UUID
    revisions: dict[str, int] = Field(min_length=1)
    pause: bool
