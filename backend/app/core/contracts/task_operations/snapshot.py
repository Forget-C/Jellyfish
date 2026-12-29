"""受理时分开固定原始意图与实际执行输入。"""

import json
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, replace
from typing import NamedTuple

from pydantic import BaseModel, ConfigDict, Field

from .definition import business_fields
from .feedback import FeedbackBinding
from .registry import OperationRegistry
from .submission import Identifier, TrustedContext, validate_submission


def encode_intent(payload: Mapping[str, object]) -> str:
    """受理和查回按相同的键序比较提交意图。"""
    return json.dumps(payload, sort_keys=True)


class Decision(NamedTuple):
    """获准答复及其来源。"""

    wait_id: str
    choice: str
    source: str


class FileInput(BaseModel):
    """文件引用由业务解析为稳定标识，按使用位置与序号定位。"""

    model_config = ConfigDict(strict=True, frozen=True, extra="forbid")
    file_id: Identifier
    position: Identifier
    index: int = Field(ge=0)


class WaitingDecision(BaseModel):
    """由业务给定原等待项与获准的选项标识。"""

    model_config = ConfigDict(strict=True, frozen=True, extra="forbid")
    wait_id: Identifier
    choices: tuple[Identifier, ...] = Field(min_length=1)


@dataclass(frozen=True, slots=True)
class InputSnapshot:
    """在可信范围内比较原始意图。规范 JSON 避免共享可变业务资料。"""

    context: TrustedContext
    request_id: str
    intent: str
    parameters: str
    resolved: str
    files: tuple[FileInput, ...]
    waiting: WaitingDecision | None
    decision: Decision | None = None

    def supplement(self, wait_id: str, choice: str, *, source: str) -> "InputSnapshot":
        """业务已核准答复来源。决定单独留存，不能覆盖执行参数或重新授权。"""
        if not isinstance(source, str) or not source.strip():
            raise ValueError("invalid_source")
        if (
            self.waiting is None or self.decision is not None
            or self.waiting.wait_id != wait_id or choice not in self.waiting.choices
        ):
            raise ValueError("outside_wait")
        return replace(self, decision=Decision(wait_id=wait_id, choice=choice, source=source))

    def invoke(
        self, registry: OperationRegistry, *, feedback: FeedbackBinding | None = None
    ) -> object:
        """仅交给原操作版本，每次从冻结参数独立解码。"""
        # 从解析时的原始字段重建，避免再次转换已归一化的值，并核对默认值未漂移。
        return self.context.dispatch(
            registry, self.request_id, json.loads(self.resolved), feedback,
            expected_parameters=json.loads(self.parameters),
        )


def capture_input(
    registry: OperationRegistry, context: TrustedContext, request: Mapping[str, object],
    resolved: Mapping[str, object], *, files: Sequence[FileInput] = (),
    waiting: WaitingDecision | None = None,
) -> InputSnapshot:
    """业务入口提供服务端解析结果。原请求与解析结果分别受提交和业务约束。"""
    original = validate_submission(context, request)
    actual = validate_submission(context, {**request, "payload": resolved})
    operation = registry.lookup(context.operation_key, context.operation_version)
    intent = encode_intent(original.payload)
    operation.validate_input(dict(original.payload), target=context.target)
    model = operation.validate_input(dict(actual.payload), target=context.target)
    fixed = validate_submission(context, {**request, "payload": business_fields(model)})
    references = tuple(FileInput.model_validate(item) for item in files)
    if len({(ref.position, ref.index) for ref in references}) != len(references):
        raise ValueError("duplicate_file_position")
    return InputSnapshot(
        context, original.request_id, intent, json.dumps(fixed.payload, sort_keys=True),
        encode_intent(actual.payload), references, waiting,
    )
