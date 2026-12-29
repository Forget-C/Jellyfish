"""按可信的远端事实选择原工作引用，不维护本地任务状态。"""

from collections.abc import Callable
from dataclasses import dataclass
from typing import Literal, Protocol

Action = Literal["submit", "query", "poll", "cancel", "download", "resume", "answer"]
ActionHandler = Callable[[str], object]


class RemoteOperation(Protocol):
    """回执仅依赖提供方模式与按名核实的动作。"""

    @property
    def provider_mode(self) -> str: ...

    def require_action(self, action: Action) -> ActionHandler: ...


@dataclass(frozen=True, slots=True)
class RemoteReceipt:
    """由调用方提供当前事实，核实原请求时不接受替换引用。"""

    request_ref: str
    status: Literal["unsent", "unknown", "accepted", "waiting", "result", "failed"]
    remote_ref: str | None = None
    result_ref: str | None = None

    def __post_init__(self) -> None:
        """拒绝缺失或矛盾的引用，尤其不能把已有远端号的工作当作未发。"""
        for ref in (self.request_ref, self.remote_ref, self.result_ref):
            if ref is not None and (not isinstance(ref, str) or not ref.strip()):
                raise ValueError("invalid_remote_receipt")
        if (
            self.request_ref is None
            or self.status not in ("unsent", "unknown", "accepted", "waiting", "result", "failed")
        ):
            raise ValueError("invalid_remote_receipt")
        if (
            (self.status in ("unsent", "unknown") and self.remote_ref is not None)
            or (self.status in ("accepted", "waiting") and self.remote_ref is None)
            or (self.status == "result") != (self.result_ref is not None)
        ):
            raise ValueError("invalid_remote_receipt")

    def invoke(
        self, operation: RemoteOperation, action: Action, *, authorized: bool,
    ) -> object:
        """可信调用方逐次核权，动作结果仅返回给调用方。"""
        handler = operation.require_action(action)
        if authorized is True and operation.provider_mode == "remote":
            if (self.status, action) in (("unsent", "submit"), ("unknown", "query")):
                return handler(self.request_ref)
            if self.status in ("accepted", "waiting") and action in ("poll", "cancel"):
                if self.remote_ref:
                    return handler(self.remote_ref)
            if self.status == "result" and action == "download" and self.result_ref:
                return handler(self.result_ref)
        raise ValueError(f"remote_action_denied: {action} ({self.status})")
