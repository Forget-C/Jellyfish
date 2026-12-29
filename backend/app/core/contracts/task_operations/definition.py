"""由业务提供输入约定与执行入口。"""

from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from types import MappingProxyType
from typing import Generic, Literal, TypeVar, cast, get_args

from pydantic import BaseModel, ValidationError

from .feedback import Feedback, FeedbackBinding, FeedbackError, Waiting

Action = Literal["submit", "query", "poll", "cancel", "download", "resume", "answer"]
ActionHandler = Callable[[str], object]
InputT = TypeVar("InputT", bound=BaseModel)


class ExecutionFailure(ValueError):
    """执行器失败或结果无效，可按约定请求失败收尾。"""


@dataclass(frozen=True, slots=True)
class ReportedFailure:
    """业务主动返回明确失败，不携带私有信息。"""


@dataclass(frozen=True, slots=True)
class OperationDefinition(Generic[InputT]):
    """同一份定义将校验得到的业务输入类型与执行器参数关联。"""

    operation_key: str
    operation_version: int
    input_model: type[InputT]
    execute: Callable[[InputT], object] | Callable[[InputT, Feedback], object]
    call_mode: Literal["sync", "async"] = "sync"
    return_mode: Literal["once", "incremental"] = "once"
    provider_mode: Literal["direct", "remote"] = "direct"
    resources: frozenset[str] = frozenset()

    actions: Mapping[Action, ActionHandler] = field(default_factory=dict)
    required_actions: frozenset[Action] = frozenset()

    feedback: frozenset[str] = frozenset()

    output_model: type[BaseModel] | None = None

    def __post_init__(self) -> None:
        """装配前固定能力快照，必需动作缺失时拒绝整项定义。"""
        object.__setattr__(self, "resources", frozenset(self.resources))
        object.__setattr__(self, "required_actions", frozenset(self.required_actions))
        object.__setattr__(self, "actions", MappingProxyType(dict(self.actions)))
        reference = f"{self.operation_key}@{self.operation_version}"
        if self.call_mode not in ("sync", "async"):
            raise ValueError(f"invalid_call_mode: {reference}")
        if self.return_mode not in ("once", "incremental"):
            raise ValueError(f"invalid_return_mode: {reference}")
        if self.provider_mode not in ("direct", "remote"):
            raise ValueError(f"invalid_provider_mode: {reference}")
        object.__setattr__(self, "feedback", frozenset(self.feedback))
        if not self.feedback <= {"stage", "progress", "body", "checkpoint", "wait"}:
            raise ValueError(f"invalid_feedback: {reference}")
        actions = self.required_actions.union(self.actions)
        if not actions.issubset(get_args(Action)):
            raise ValueError(f"invalid_actions: {reference}")
        for action in sorted(actions):
            if not callable(self.actions.get(action)):
                raise ValueError(f"missing_action: {reference} {action}")

    def require_action(self, action: Action) -> ActionHandler:
        """按名称取业务动作。调用者须另核实权限，并传入相应请求或结果引用。"""
        if action not in self.actions:
            raise ValueError(f"unsupported_action: {action}")
        return self.actions[action]

    def validate_input(self, payload: dict[str, object], *, target: str | None = None) -> InputT:
        """校验上下文仅传可信目标，由业务模型解释，不混入提交资料。"""
        try:
            data = self.input_model.model_validate(
                payload, strict=True, extra="forbid", context=target
            )
        except ValidationError as exc:
            # 不向调用方暴露业务原值或自定义校验消息。
            reason = exc.errors(include_input=False, include_context=False)[0]["type"]
            raise ValueError(f"invalid_input: {reason}") from None
        return data

    def run_validated(
        self, payload: dict[str, object], feedback: FeedbackBinding | None = None,
        *, target: str | None = None,
    ) -> object:
        """只向执行器传递符合本版约定的输入。"""
        data = self.validate_input(payload, target=target)
        if self.feedback:
            if feedback is None:
                raise ValueError("missing_feedback")
            scope = feedback.claim.context
            if (scope.operation_key, scope.operation_version, scope.target) != (
                self.operation_key, self.operation_version, target
            ):
                raise ValueError("feedback_denied")
            callbacks = feedback.bind(self.feedback)
        else:
            callbacks = None

        try:
            if callbacks is None:
                result = cast(Callable[[InputT], object], self.execute)(data)
            else:
                result = cast(Callable[[InputT, Feedback], object], self.execute)(data, callbacks)
        except FeedbackError:
            raise
        except Exception:
            raise ExecutionFailure("execution_exception") from None

        if isinstance(result, ReportedFailure):
            raise ExecutionFailure("reported_failure")
        if isinstance(result, Waiting):
            if feedback is None or "wait" not in self.feedback:
                raise FeedbackError("feedback_denied")
            return feedback.accept_wait(result)
        if self.output_model is None:
            return result
        try:
            if isinstance(result, self.output_model):
                result = result.model_dump()
            return self.output_model.model_validate(result, strict=True, extra="forbid")
        except ValidationError:
            raise ExecutionFailure("invalid_output") from None
