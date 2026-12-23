"""任务生命周期共享契约，不包含供应商或执行恢复实现。"""

from enum import Enum

from pydantic import BaseModel


TASK_STATUS_EVENT = "task.status"
TASK_TEXT_DELTA_EVENT = "text.delta"
TASK_MEDIA_OUTPUT_EVENT = "media.output"
TASK_TRACKING_INTERRUPTED = "tracking_interrupted"


def validate_public_text_field(output: type[BaseModel], field: str | None) -> None:
    """Reject declarations that do not name a top-level string output."""
    if field is not None and (field not in output.model_fields or output.model_fields[field].annotation is not str):
        raise ValueError(f"{output.__name__}.{field} is not a text output field")


class OperationSource(str, Enum):
    """受理入口指定的原始来源，与 Worker 执行者及审批人分开。"""

    user = "user"
    assistant = "assistant"
    mcp = "mcp"
    system = "system"


class TaskStatus(str, Enum):
    """本地任务唯一主状态；终态不允许重新进入执行。"""

    queued = "queued"
    running = "running"
    succeeded = "succeeded"
    failed = "failed"
    cancelled = "cancelled"


TERMINAL_TASK_STATUSES = frozenset({TaskStatus.succeeded, TaskStatus.failed, TaskStatus.cancelled})


class TaskExecutionMode(str, Enum):
    """区分请求内执行与受理后可继续查询的供应商任务。"""

    direct = "direct"
    remote = "remote"
