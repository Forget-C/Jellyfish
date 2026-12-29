"""C-01、C-02 双端装配只核对业务声明，保留角色依赖。"""

from dataclasses import replace

import pytest
from pydantic import BaseModel

from app.core.contracts.task_operations import OperationDefinition, OperationRegistry
from tests.task_operations.evidence import rejected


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
            with rejected(AttributeError):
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
            "actions": {"query": lambda ref: str(ref), "poll": lambda ref: str(ref)},
            "resources": frozenset({"private-data"}),
            "provider_mode": "remote",
            "return_mode": "incremental",
            "call_mode": "async",
        }
        worker[1] = replace(worker[1], **{change: values[change]})
        reason = f"capability_mismatch: sample@2 {reason}"
    with rejected(ValueError) as error:
        OperationRegistry.assemble_pair(api, worker)
    assert str(error.value) == reason


def test_invalid_executor_rejected_without_disturbing_running_pair() -> None:
    def attempt_change(_: Request) -> str:
        with rejected(AttributeError):
            setattr(worker.lookup("sample", 2), "execute", str)
        return "unchanged"

    source = declarations("worker")
    source[0] = replace(source[0], execute=attempt_change)
    _, worker = OperationRegistry.assemble_pair(declarations("api"), source)
    source[1] = replace(source[1], execute=None)
    with rejected(ValueError, match="^invalid_executor: sample@2$"):
        OperationRegistry.assemble_pair(declarations("api"), source)
    assert worker.invoke("sample", 1, {}) == "unchanged"
    assert worker.invoke("sample", 2, {}) == "worker"


def test_ordinary_extension_preserves_original_pair_and_grants_no_actions() -> None:
    """G-03、G-04 只追加业务声明，不扩展执行器权限。"""
    received: list[str] = []

    class LineInput(BaseModel):
        text: str

    def count_lines(data: LineInput) -> int:
        received.append(data.text)
        return len(data.text.splitlines())

    def check_original(registry: OperationRegistry, role: str) -> None:
        for version in (1, 2):
            original = registry.lookup("sample", version)
            assert set(original.actions) == {"query"}
            assert original.require_action("query")("ref") == role
            assert registry.invoke("sample", version, {}) == role
            with rejected(ValueError, match="^unsupported_action: cancel$"):
                original.require_action("cancel")
        with rejected(ValueError, match="^unsupported_version: sample@3$"):
            registry.invoke("sample", 3, {})

    api, worker = declarations("api"), declarations("worker")
    before = OperationRegistry.assemble_pair(api, worker)
    for registry, role in zip(before, ("api", "worker"), strict=True):
        check_original(registry, role)
        with rejected(ValueError, match="^unknown_operation: count_lines$"):
            registry.lookup("count_lines", 1)

    addition = OperationDefinition("count_lines", 1, LineInput, count_lines)
    after = OperationRegistry.assemble_pair([*api, addition], [*worker, addition])
    for registry, role in zip(after, ("api", "worker"), strict=True):
        check_original(registry, role)
        extension = registry.lookup("count_lines", 1)
        assert not extension.actions
        assert not extension.feedback
        assert not extension.resources

    assert after[1].invoke("count_lines", 1, {"text": "海面\n灯塔"}) == 2
    assert received == ["海面\n灯塔"]


def test_pair_requires_same_input_contract():
    class Other(BaseModel):
        count: int

    worker = OperationDefinition("sample", 1, Other, lambda _: "worker",
                                 actions={"query": lambda _: "worker"},
                                 required_actions=frozenset({"query"}))
    with rejected(ValueError, match="capability_mismatch: sample@1 input_model"):
        OperationRegistry.assemble_pair(declarations("api")[:1], [worker])


def test_registry_rejects_unusable_references_and_signatures():
    operation = declarations("api")[0]
    with rejected(ValueError, match="invalid_key"):
        OperationRegistry([replace(operation, operation_key=" ")])
    for action in ("wait", "progress"):
        with rejected(ValueError, match="invalid_executor"):
            OperationRegistry([replace(operation, feedback=frozenset({action}))])
    with rejected(ValueError, match="invalid_executor"):
        OperationRegistry([replace(operation, execute=lambda data, feedback: data)])
