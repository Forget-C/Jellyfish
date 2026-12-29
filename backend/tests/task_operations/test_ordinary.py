"""无模型普通操作，B-01、E-01。"""

import pytest
from pydantic import BaseModel

from app.core.contracts.task_operations import OperationDefinition, OperationRegistry
from tests.task_operations.evidence import rejected


class TextInput(BaseModel):
    text: str


@pytest.mark.parametrize("form", ["function", "method", "object"])
def test_plain_operation_returns_once(form: str) -> None:
    received: list[TextInput] = []

    def measure(data: TextInput) -> int:
        received.append(data)
        return len(data.text)

    class Meter:
        def __call__(self, data: TextInput) -> int:
            return measure(data)

    meter = Meter()
    executor = {"function": measure, "method": meter.__call__, "object": meter}[form]
    registry = OperationRegistry([OperationDefinition("measure", 1, TextInput, executor)])

    assert registry.invoke("measure", 1, {"text": "星光"}) == 2
    assert received == [TextInput(text="星光")]


def test_required_input_rejected_before_any_action() -> None:
    actions: list[str] = []

    def measure(data: TextInput) -> int:
        actions.extend(["execute", "submit", "deliver"])
        return len(data.text)

    registry = OperationRegistry([OperationDefinition("measure", 1, TextInput, measure)])

    with rejected(ValueError, match="^invalid_input: missing$"):
        registry.invoke("measure", 1, {})
    assert actions == []
