"""精确操作引用与只读旧记录，C-03、C-04。"""

from dataclasses import dataclass, replace

import pytest
from pydantic import BaseModel

from app.core.contracts.task_operations import OperationDefinition, OperationRegistry
from tests.task_operations.evidence import rejected


class Data(BaseModel):
    text: str


@dataclass(frozen=True)
class Accepted:
    version: int | None
    result: str
    title: str = "原题"
    model: str = "sample"
    display: str = "compact"
    output_version: int = 1


def test_reselecting_version_preserves_accepted_reference() -> None:
    first = OperationDefinition("format", 1, Data, lambda data: data.text.lower())
    second = OperationDefinition("format", 2, Data, lambda data: data.text.upper())
    registry = OperationRegistry([second, first])
    record = Accepted(first.operation_version, "abc")
    payload = {"text": "Abc"}
    assert registry.invoke("format", second.operation_version, payload) == "ABC"
    changed = replace(record, title="新题", model="other", display="full", output_version=2)
    assert registry.invoke("format", changed.version, payload) == record.result


def test_conflict_never_overwrites_an_existing_definition() -> None:
    first = OperationDefinition("format", 1, Data, lambda data: data.text.lower())
    other = OperationDefinition("format", 1, Data, lambda data: data.text.upper())
    registry = OperationRegistry([first])
    for pair in ([first, other], [other, first]):
        with rejected(ValueError, match="^duplicate_operation: format@1$"):
            OperationRegistry(pair)
        assert registry.lookup("format", 1) is first


@pytest.mark.parametrize(("key", "version", "reason"), [
    ("unknown", 1, "unknown_operation: unknown"),
    ("format", None, "missing_version: format"),
    ("format", 3, "unsupported_version: format@3"),
    ("format", True, "invalid_version: format"),
    ("format", 1.0, "invalid_version: format"),
])
def test_invalid_reference_stops_before_any_action(key, version, reason) -> None:
    actions: list[str] = []

    def execute(data: Data) -> str:
        actions.extend(["execute", "submit", "deliver"])
        return data.text

    registry = OperationRegistry([OperationDefinition("format", 1, Data, execute)])
    with rejected(ValueError, match=f"^{reason}$"):
        registry.invoke(key, version, {"text": "sensitive"})
    assert not actions


@pytest.mark.parametrize("version", [None, 1])
def test_readable_old_result_does_not_grant_execution(version: int | None) -> None:
    record = Accepted(version, "保存的结果")
    registry = OperationRegistry([OperationDefinition("format", 2, Data, lambda data: data.text)])
    with rejected(ValueError, match="missing_version|unsupported_version"):
        registry.lookup("format", record.version)
    assert record.result == "保存的结果"


@pytest.mark.parametrize("version", [None, False, 0, -1, 1.0, "1"])
def test_invalid_registration_version_is_rejected(version) -> None:
    with rejected(ValueError, match="^invalid_version: format$"):
        OperationRegistry([OperationDefinition("format", version, Data, lambda data: data.text)])
