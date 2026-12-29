"""由可信调用方绑定本轮领取事实，业务只接收受限回调。"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from typing import TYPE_CHECKING, Literal

if TYPE_CHECKING:
    from .submission import TrustedContext


@dataclass(frozen=True, slots=True)
class Claim:
    """每次领取使用独立 round_id，同进程重领也不能复用。"""

    context: TrustedContext
    request_id: str
    worker_id: str
    round_id: str
    allowed: frozenset[str]

    def __post_init__(self) -> None:
        for identifier in (self.request_id, self.worker_id, self.round_id):
            if not isinstance(identifier, str) or not identifier.strip():
                raise ValueError("invalid_claim")
        object.__setattr__(self, "allowed", frozenset(self.allowed))


@dataclass(frozen=True, slots=True)
class Stage:
    """只描述工作阶段，不表示任务终态。"""

    name: Literal["running", "saving"]


@dataclass(frozen=True, slots=True)
class Feedback:
    """执行器只持有业务回调。"""

    stage: Callable[[Literal["running", "saving"]], None]


@dataclass(frozen=True, slots=True)
class FeedbackBinding:
    """当前资格及接收方均由任务侧提供。"""

    claim: Claim
    current: Callable[[], Claim | None]
    receive: Callable[[Claim, Stage], None]

    def require(self, actions: frozenset[str]) -> None:
        """执行前及每次接收前重核当前领取事实和动作范围。"""
        if self.current() != self.claim or not actions <= self.claim.allowed:
            raise ValueError("feedback_denied")

    def bind(self, declared: frozenset[str]) -> Feedback:
        """将反馈固定到本轮目标。"""
        self.require(declared)

        def stage(name: Literal["running", "saving"]) -> None:
            if not isinstance(name, str) or name not in ("running", "saving"):
                raise ValueError("invalid_stage")
            self.require(frozenset({"stage"}))
            self.receive(self.claim, Stage(name))

        return Feedback(stage)
