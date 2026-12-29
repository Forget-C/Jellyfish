"""由业务提供输入约定与执行入口。"""

from collections.abc import Callable
from dataclasses import dataclass
from typing import Generic, TypeVar

from pydantic import BaseModel, ValidationError

InputT = TypeVar("InputT", bound=BaseModel)


@dataclass(frozen=True, slots=True)
class OperationDefinition(Generic[InputT]):
    """同一份定义将校验得到的业务输入类型与执行器参数关联。"""

    operation_key: str
    operation_version: int
    input_model: type[InputT]
    execute: Callable[[InputT], object]

    def run_validated(self, payload: dict[str, object]) -> object:
        """只向执行器传递符合本版约定的输入。"""
        try:
            data = self.input_model.model_validate(payload, strict=True, extra="forbid")
        except ValidationError as exc:
            # 不向调用方暴露业务原值或自定义校验消息。
            reason = exc.errors(include_input=False, include_context=False)[0]["type"]
            raise ValueError(f"invalid_input: {reason}") from None
        return self.execute(data)
