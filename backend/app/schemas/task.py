"""任务通用查询契约；业务输入与调试信息不进入任务中心列表。"""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.studio.character_looks import LookTaskBasis
from app.core.contracts.task_presentation import TaskResultPresentation
from app.core.contracts.task import TASK_STATUS_EVENT, TaskStatus
from app.core.contracts.generation_delivery import GenerationDeliveryResult

RemoteCancellationStatus = Literal["requested", "unsupported", "accepted", "confirmed", "rejected", "unconfirmed"]


class TaskCreatedRead(BaseModel):
    """业务任务创建的统一回执。"""

    task_id: str
    status: TaskStatus
    reused: bool = False


class TaskRetryRequest(BaseModel):
    """重试请求携带一个稳定的动作标识。"""

    model_config = ConfigDict(extra="forbid")
    request_id: str = Field(min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")


class TaskStatusRead(BaseModel):
    """任务主表的轻量运行视图。"""

    task_id: str
    status: TaskStatus
    stage: str
    progress: int | None = Field(None, ge=0, le=100)
    cancel_requested: bool = False
    remote_cancellation: RemoteCancellationStatus | None = None
    cancel_requested_at_ts: float | None = None
    started_at_ts: float | None = None
    finished_at_ts: float | None = None
    elapsed_ms: int | None = None
    retry_of_task_id: str | None = None
    supported_events: list[str] = Field(default_factory=lambda: [TASK_STATUS_EVENT])


class TaskEventRead(BaseModel):
    """One committed event in a task's resumable stream."""

    task_id: str
    cursor: int
    type: str
    payload: dict


class TaskSourceRead(BaseModel):
    """已经确认存在的业务来源，供前端构造回跳路径。"""

    kind: str
    id: str
    title: str
    project_id: str | None = None
    chapter_id: str | None = None
    sequence_id: str | None = None
    scene_id: str | None = None
    question_id: str | None = None
    canvas_id: str | None = None
    run_id: str | None = None
    node_id: str | None = None
    check_card_id: str | None = None
    check_report_id: str | None = None


class TaskListItemRead(TaskStatusRead):
    """任务中心只展示通用任务信息及唯一来源。"""

    source: TaskSourceRead | None = None
    task_kind: str
    title: str
    target_type: str | None = None
    target_id: str | None = None
    project_id: str | None = None
    created_at_ts: float
    updated_at_ts: float


class TaskPageRead(BaseModel):
    """以创建时间和 ID 游标翻页，避免新任务插入造成历史页偏移。"""

    items: list[TaskListItemRead]
    next_cursor: str | None = None


class TaskOutputRead(BaseModel):
    """已保存的媒体输出，字节删除后仍保留文件身份供历史查询。"""

    ordinal: int
    file_id: str
    media_type: str
    delivery_status: str | None = None
    delivery_reason: str | None = None
    deleted: bool = False


class TaskPartialResultRead(BaseModel):
    """Already published text retained after an unsuccessful execution."""

    field: str
    text: str


class StageUsage(BaseModel):
    """按来源拆开实收、估算及未收到回执的请求。"""

    requests: int = 0
    tools: int = 0
    corrections: int = 0
    elapsed_ms: int = 0
    input_tokens: int = 0
    output_tokens: int = 0
    estimated_input: int = 0
    estimated_output: int = 0
    cached_tokens: int | None = None
    unavailable: int = 0


class TaskUsage(BaseModel):
    """章节任务执行回执。"""

    provider: str
    model: str
    elapsed_ms: int
    stages: dict[str, StageUsage]
    plan: StageUsage | None = None


class TaskResultRead(TaskStatusRead):
    """业务面板按需查询结果，媒体结果由输出关系生成，不复制到任务 JSON。"""

    initiator_user_id: str | None = None
    operation_source: str | None = None
    decision_user_id: str | None = None
    result: dict | None = None
    usage: TaskUsage | None = None
    partial_result: TaskPartialResultRead | None = None
    operation_key: str | None = None
    output_version: int | None = None
    metadata: dict | None = None
    look_basis: LookTaskBasis | None = Field(None, exclude_if=lambda value: value is None)
    presentation: TaskResultPresentation | None = None
    outputs: list[TaskOutputRead] = Field(default_factory=list)
    generation_delivery: GenerationDeliveryResult | None = None
    error: str = ""
    error_code: str | None = None


class TaskCancelRequest(BaseModel):
    """用户发起取消时可附带简短原因。"""

    queued_only: bool = Field(False, strict=True, description="只撤回尚未启动的排队任务，已启动返回 409，终态沿用原回执")

    reason: str | None = Field(None, max_length=255)


class TaskCancelRead(BaseModel):
    """取消结果直接反映服务裁决后的任务状态。"""

    task_id: str
    status: TaskStatus
    cancel_requested: bool
    remote_cancellation: RemoteCancellationStatus | None = None
    cancel_requested_at_ts: float | None = None
    effective_immediately: bool = False


class TaskOutputHistoryRead(TaskOutputRead):
    """业务面板的生成历史条目，身份由任务和输出序号组成。"""

    task_id: str
    created_at_ts: float


class TaskOutputPageRead(BaseModel):
    """按任务创建顺序和输出序号翻页的媒体历史。"""

    items: list[TaskOutputHistoryRead]
    next_cursor: str | None = None


class ActorImageParametersRead(BaseModel):
    """当前演员图片的历史生成参数；只投影已保存的公开字段。"""

    task_id: str
    created_at_ts: float
    model_name: str | None = None
    view_angle: str | None = None
    reference_count: int | None = None
    execution_prompt: str | None = None
    parameters: dict[str, str] = Field(default_factory=dict)
