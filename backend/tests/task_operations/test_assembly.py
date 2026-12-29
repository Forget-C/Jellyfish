"""C-01、C-02 双端装配只核对业务声明，保留角色依赖。"""

from dataclasses import replace

import pytest
from pydantic import BaseModel

from app.core.contracts.task_operations import OperationDefinition, OperationRegistry


class Request(BaseModel):
    pass


def declarations(role: str) -> list[OperationDefinition[Request]]:
    return [
        OperationDefinition("sample", version, Request, lambda _: role,
                            actions={"query": lambda _: role}, required_actions=frozenset({"query"}))
        for version in (1, 2)
    ]


def test_same_declarations_keep_local_handlers_and_read_only_dispatch() -> None:
    source = declarations("worker")
    api, worker = OperationRegistry.assemble_pair(declarations("api"), reversed(source))
    source.clear()
    for registry, role in ((api, "api"), (worker, "worker")):
        for version in (1, 2):
            definition = registry.lookup("sample", version)
            assert definition.require_action("query")("ref") == role
            with pytest.raises(AttributeError):
                setattr(definition, "execute", str)
            assert registry.invoke("sample", version, {}) == role


@pytest.mark.parametrize("change,reason", [
    ("duplicate", "duplicate_operation: sample@1"),
    ("missing", "worker_missing: sample@2"),
    ("version", "worker_missing: sample@2, api_missing: sample@3"),
    ("required_actions", "required_actions"),
    ("actions", "actions"),
    ("resources", "resources"),
    ("provider_mode", "provider_mode"),
    ("return_mode", "return_mode"),
    ("call_mode", "call_mode"),
])
def test_incomplete_pair_is_rejected_before_use(change: str, reason: str) -> None:
    api = declarations("api")
    worker = declarations("private-data")
    if change == "duplicate":
        worker.append(worker[0])
    elif change == "missing":
        worker.pop()
    elif change == "version":
        worker[1] = replace(worker[1], operation_version=3)
    else:
        values = {
            "required_actions": frozenset(),
            "actions": {"query": str, "poll": str},
            "resources": frozenset({"private-data"}),
            "provider_mode": "remote",
            "return_mode": "incremental",
            "call_mode": "async",
        }
        worker[1] = replace(worker[1], **{change: values[change]})
        reason = f"capability_mismatch: sample@2 {reason}"
    with pytest.raises(ValueError) as error:
        OperationRegistry.assemble_pair(api, worker)
    assert str(error.value) == reason


def test_invalid_executor_rejected_without_disturbing_running_pair() -> None:
    def attempt_change(_: Request) -> str:
        with pytest.raises(AttributeError):
            setattr(worker.lookup("sample", 2), "execute", str)
        return "unchanged"

    source = declarations("worker")
    source[0] = replace(source[0], execute=attempt_change)
    _, worker = OperationRegistry.assemble_pair(declarations("api"), source)
    source[1] = replace(source[1], execute=None)
    with pytest.raises(ValueError, match="^invalid_executor: sample@2$"):
        OperationRegistry.assemble_pair(declarations("api"), source)
    assert worker.invoke("sample", 1, {}) == "unchanged"
    assert worker.invoke("sample", 2, {}) == "worker"
