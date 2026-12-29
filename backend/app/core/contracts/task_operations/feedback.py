"""由可信调用方绑定本轮领取事实，业务只接收受限回调。"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from typing import Literal, final

from .context import AuthorizedScope


class FeedbackError(ValueError):
    """区分受限反馈拒绝与业务执行异常。"""


@dataclass(frozen=True, slots=True)
class Claim:
    """每次领取使用独立 round_id，同进程重领也不能复用。"""

    context: AuthorizedScope
    request_id: str
    worker_id: str
    round_id: str
    allowed: frozenset[str]

    def __post_init__(self) -> None:
        for identifier in (self.request_id, self.worker_id, self.round_id):
            if not isinstance(identifier, str) or not identifier.strip():
                raise FeedbackError("invalid_claim")
        object.__setattr__(self, "allowed", frozenset(self.allowed))


@dataclass(frozen=True, slots=True)
class Stage:
    """只描述工作阶段，不表示任务终态。"""

    name: Literal["running", "saving"]


@dataclass(frozen=True, slots=True)
class Progress:
    """百分比仅描述进展，100 也不能代表任务成功。"""

    percent: int


def _references(values: tuple[str, ...]) -> bool:
    return isinstance(values, tuple) and all(
        isinstance(value, str) and value.strip() for value in values
    )


@dataclass(frozen=True, slots=True)
class Checkpoint:
    """业务解释依据及范围引用。独立保留的片段不代表整体采用。"""

    basis: str
    completed: tuple[str, ...]
    retained: tuple[str, ...] = ()

    def __post_init__(self) -> None:
        if not (
            _references((self.basis,)) and _references(self.completed)
            and _references(self.retained) and set(self.retained) <= set(self.completed)
        ):
            raise FeedbackError("invalid_checkpoint")


@dataclass(frozen=True, slots=True)
class Waiting:
    """仅传递接续依据，不交付或启动新工作。"""

    request_id: str
    checkpoint: Checkpoint
    pending: tuple[str, ...]

    def __post_init__(self) -> None:
        if not (
            _references((self.request_id,)) and isinstance(self.checkpoint, Checkpoint)
            and self.pending and _references(self.pending)
            and set(self.pending).isdisjoint(self.checkpoint.completed)
        ):
            raise FeedbackError("invalid_wait")

    def continuation(self, request_id: str, basis: str) -> tuple[str, ...]:
        """业务提供核实后的当前依据，只有原工作可沿用待处理范围。"""
        if request_id != self.request_id:
            raise FeedbackError("wrong_request")
        if basis != self.checkpoint.basis:
            raise FeedbackError("basis_changed")
        return self.pending


@final
class Feedback:
    """执行器只持有业务回调。"""

    def __init__(
        self, *, stage: Callable[[Literal["running", "saving"]], None] | None,
        progress: Callable[[int], None] | None, checkpoint: Callable[[Checkpoint], None] | None,
        body: Callable[[str], None] | None,
    ) -> None:
        if stage is not None:
            self.stage = stage
        if progress is not None:
            self.progress = progress
        if checkpoint is not None:
            self.checkpoint = checkpoint
        if body is not None:
            self.body = body


@dataclass(frozen=True, slots=True)
class FeedbackBinding:
    """当前资格及接收方均由任务侧提供。"""

    claim: Claim
    current: Callable[[], Claim | None]
    receive: Callable[[Claim, Stage | Progress | Checkpoint], None]
    receive_body: Callable[[Claim, str], None] | None = None
    checkpoints: tuple[Checkpoint, ...] = ()
    waits: tuple[Waiting, ...] = ()

    def accept_wait(self, value: Waiting) -> Waiting:
        """等待作为独立结果返回，不能穿过成功输出路径。"""
        for approved in self.waits:
            if approved == value and approved.request_id == self.claim.request_id:
                self.require(frozenset({"wait"}))
                return approved
        raise FeedbackError("feedback_denied")

    def require(self, actions: frozenset[str]) -> None:
        """执行前及每次接收前重核当前领取事实和动作范围。"""
        if self.current() != self.claim or not actions <= self.claim.allowed:
            raise FeedbackError("feedback_denied")

    def bind(self, declared: frozenset[str]) -> Feedback:
        """将反馈固定到本轮目标。"""
        self.require(declared)

        def stage(name: Literal["running", "saving"]) -> None:
            if not isinstance(name, str) or name not in ("running", "saving"):
                raise FeedbackError("invalid_stage")
            self.require(frozenset({"stage"}))
            self.receive(self.claim, Stage(name))

        def progress(percent: int) -> None:
            if not isinstance(percent, int) or isinstance(percent, bool) or not 0 <= percent <= 100:
                raise FeedbackError("invalid_progress")
            self.require(frozenset({"progress"}))
            self.receive(self.claim, Progress(percent))

        body_callback = None
        if "body" in declared:
            receive = self.receive_body
            if receive is None:
                raise FeedbackError("missing_body_receiver")

            def body(text: str) -> None:
                if not isinstance(text, str) or not text:
                    raise FeedbackError("invalid_body")
                self.require(frozenset({"body"}))
                receive(self.claim, text)

            body_callback = body

        def checkpoint(value: Checkpoint) -> None:
            """只转发可信侧批准的对象，避免附带执行器私有数据。"""
            for approved in self.checkpoints:
                if approved == value:
                    self.require(frozenset({"checkpoint"}))
                    self.receive(self.claim, approved)
                    return
            raise FeedbackError("feedback_denied")
        return Feedback(
            stage=stage if "stage" in declared else None,
            progress=progress if "progress" in declared else None,
            body=body_callback, checkpoint=checkpoint if "checkpoint" in declared else None,
        )
