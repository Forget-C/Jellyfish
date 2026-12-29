"""单项任务提交边界。可信事实由业务入口核实，不接受载荷自行授权。"""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, JsonValue, ValidationError, field_validator

from .feedback import FeedbackBinding
from .registry import OperationRegistry


Identifier = Annotated[str, Field(pattern=r"\S")]


class OperationReference(BaseModel):
    """业务入口核准的引用与提交引用使用相同约束。"""

    model_config = ConfigDict(
        frozen=True, strict=True, extra="forbid",
        hide_input_in_errors=True, allow_inf_nan=False,
    )
    operation_key: Identifier
    operation_version: int = Field(gt=0)


class TrustedContext(OperationReference):
    """按请求提供的已授权范围，业务另行持有智能操作归属与累计。"""

    tenant_id: Identifier
    user_id: Identifier
    source: Identifier
    target: Identifier
    project_id: Identifier | None = None
    expected_revision: Identifier | None = None

    def dispatch(
        self, registry: OperationRegistry, request_id: str, payload: dict[str, object],
        feedback: FeedbackBinding | None = None,
    ) -> object:
        """只执行本次核准的操作版本，校验后交给登记执行器。"""
        if feedback is not None and (
            feedback.claim.context != self or feedback.claim.request_id != request_id
        ):
            raise ValueError("feedback_denied")
        operation = registry.lookup(self.operation_key, self.operation_version)
        return operation.run_validated(payload, feedback, target=self.target)


# 只保护平台控制字段。业务模型仍需约束自身的资料语义，不按正文内容推断权限。
_RESERVED = {
    key.replace("_", "").lower() for key in (
        *TrustedContext.model_fields, "task_type", "request_id", "agent_output_version",
        "execution_token", "execution_id", "can_execute", "allowed_actions", "permissions",
        "authorization", "scope", "settled_usage", "usage", "budget", "intelligent_operation_id",
        "executable_path", "executable", "handler", "module_path", "callable", "command",
        "api_key", "access_token", "token", "secret", "password", "private_key",
    )
}


def _check_keys(value: JsonValue) -> None:
    if isinstance(value, list):
        for item in value:
            _check_keys(item)
    elif isinstance(value, dict):
        for key, item in value.items():
            if key.replace("_", "").replace("-", "").lower() in _RESERVED:
                raise ValueError("reserved_field")
            _check_keys(item)


class Submission(OperationReference):
    """外部提交资料只包含单项结构、请求标识、操作引用和业务输入。"""

    task_type: Literal["single"]
    request_id: Identifier
    payload: dict[str, JsonValue]

    @field_validator("payload")
    @classmethod
    def validate_payload(cls, value: dict[str, JsonValue]) -> dict[str, JsonValue]:
        """嵌套业务数据也不得夹带控制字段。"""
        _check_keys(value)
        return value


def validate_submission(context: TrustedContext, request: dict[str, object]) -> Submission:
    """校验请求和授权引用，不触发执行。"""
    try:
        data = Submission.model_validate(request)
    except ValidationError as exc:
        error = exc.errors(include_input=False, include_context=False)[0]
        field = error["loc"][0] if error["loc"] else None
        location = field if field in dict(Submission.model_fields) else "request"
        raise ValueError(f"invalid_submission: {location}: {error['type']}") from None
    if (data.operation_key, data.operation_version) != (
        context.operation_key, context.operation_version
    ):
        raise ValueError("unauthorized_operation")
    return data


def invoke_submission(
    registry: OperationRegistry, context: TrustedContext, request: dict[str, object],
    *, feedback: FeedbackBinding | None = None,
) -> object:
    """使用可信引用调用登记的业务执行器，直接返回当次输出。"""
    data = validate_submission(context, request)
    return context.dispatch(registry, data.request_id, dict(data.payload), feedback)
