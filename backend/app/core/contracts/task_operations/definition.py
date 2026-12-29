"""由业务提供输入约定与执行入口。"""

import json
from collections.abc import AsyncIterator, Awaitable, Callable, Coroutine, Iterator, Mapping
from dataclasses import dataclass, field
from types import MappingProxyType
from typing import Any, Generic, Literal, TypeVar, cast, get_args

from pydantic import BaseModel, RootModel, ValidationError

from .feedback import Feedback, FeedbackBinding, FeedbackError, Waiting
from .remote import Action, ActionHandler, RemoteReceipt

InputT = TypeVar("InputT", bound=BaseModel)


def encode_intent(payload: Mapping[str, object]) -> str:
    """受理和查回按相同的键序比较提交意图。"""
    return json.dumps(payload, sort_keys=True)


def business_fields(value: object) -> Any:
    """展开模型实际字段，保留不参与展示的参数，避免子模型实例跳过严格校验。"""
    if isinstance(value, RootModel):
        return business_fields(value.root)
    if isinstance(value, BaseModel):
        return business_fields(dict(value))
    if isinstance(value, dict):
        return {key: business_fields(item) for key, item in value.items()}
    if isinstance(value, list):
        return [business_fields(item) for item in value]
    if isinstance(value, tuple):
        return tuple(business_fields(item) for item in value)
    return value


class ExecutionFailure(ValueError):
    """执行器失败或结果无效，可按约定请求失败收尾。"""


@dataclass(frozen=True, slots=True)
class ReportedFailure:
    """业务主动返回明确失败，不携带私有信息。"""


@dataclass(frozen=True, slots=True)
class OperationDefinition(Generic[InputT]):
    """执行器接收校验后的输入。声明任意反馈（含仅 wait）时还须接收第二个位置参数 Feedback。

    一次返回在异步完成后同样核对输出。ReportedFailure 转失败，Waiting 须经授权。
    增量只供调用方消费，无最终输出，不能绑定最终模型或交付。
    """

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
        if self.incremental and self.output_model is not None:
            raise ValueError(f"incremental_output_model: {reference}")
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

    @property
    def incremental(self) -> bool:
        """增量流没有可绑定首次成功转换的最终输出。"""
        return self.return_mode == "incremental"

    def mismatch(self, actual: "OperationDefinition[Any]") -> str | None:
        """返回首项不一致声明。两端可独立注入实现，模型须同源。"""
        checks = {
            "actions": self.actions.keys() == actual.actions.keys(),
            "required_actions": self.required_actions == actual.required_actions,
            "resources": self.resources == actual.resources,
            "input_model": self.input_model is actual.input_model,
            "output_model": self.output_model is actual.output_model,
            "feedback": self.feedback == actual.feedback,
            "provider_mode": self.provider_mode == actual.provider_mode,
            "return_mode": self.return_mode == actual.return_mode,
            "call_mode": self.call_mode == actual.call_mode,
        }
        return next((name for name, matches in checks.items() if not matches), None)

    def require_action(self, action: Action) -> ActionHandler:
        """按名称取业务动作。调用者须另核实权限，并传入相应请求或结果引用。"""
        if action not in self.actions:
            raise ValueError(f"unsupported_action: {action}")
        return self.actions[action]

    def validate_input(self, payload: Mapping[str, object], *, target: str | None = None) -> InputT:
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
        self, payload: Mapping[str, object], feedback: FeedbackBinding | None = None,
        *, target: str | None = None, expected_parameters: Mapping[str, object] | None = None,
    ) -> object:
        """只向执行器传递符合本版约定的输入。"""
        data = self.validate_input(payload, target=target)
        if expected_parameters is not None:
            actual_parameters = business_fields(data)
            if encode_intent(actual_parameters) != encode_intent(expected_parameters):
                raise ValueError("snapshot_mismatch")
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

        if isinstance(result, Awaitable):
            if self.call_mode == "async":
                return self._complete(result, feedback)
            if isinstance(result, Coroutine):
                result.close()
            raise ExecutionFailure("invalid_output")
        if self.call_mode == "async" and not isinstance(result, AsyncIterator):
            raise ExecutionFailure("invalid_output")
        return self._validate_result(result, feedback)

    async def _complete(self, pending: Awaitable[object], feedback: FeedbackBinding | None) -> object:
        try:
            result = await pending
        except FeedbackError:
            raise
        except Exception:
            raise ExecutionFailure("execution_exception") from None
        return self._validate_result(result, feedback)

    def _validate_result(self, result: object, feedback: FeedbackBinding | None) -> object:
        if isinstance(result, ReportedFailure):
            raise ExecutionFailure("reported_failure")
        # 受理或查回仅保留引用，不送入最终业务模型，也不触发收尾。
        if isinstance(result, RemoteReceipt):
            return result
        if isinstance(result, Waiting):
            if feedback is None or "wait" not in self.feedback:
                raise FeedbackError("feedback_denied")
            return feedback.accept_wait(result)
        if isinstance(result, (Iterator, AsyncIterator)) != self.incremental:
            raise ExecutionFailure("invalid_output")
        stream_type = AsyncIterator if self.call_mode == "async" else Iterator
        if self.incremental and not isinstance(result, stream_type):
            raise ExecutionFailure("invalid_output")
        if isinstance(result, Awaitable):
            if isinstance(result, Coroutine):
                result.close()
            raise ExecutionFailure("invalid_output")
        if self.output_model is None:
            return result
        try:
            if isinstance(result, self.output_model):
                # 实例可能被修改或跳过校验构造。核对实际字段，不能用重验后的转换值替换原成果。
                fields = business_fields(result)
                self.output_model.model_validate(fields, strict=True, extra="forbid", by_name=True)
                return result
            return self.output_model.model_validate(business_fields(result), strict=True, extra="forbid")
        except ValidationError:
            raise ExecutionFailure("invalid_output") from None
