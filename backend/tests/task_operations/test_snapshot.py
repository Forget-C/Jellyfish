"""D-03 通过受理快照与真实登记入口观察执行器实收。"""

import pytest
from pydantic import BaseModel, Field, field_validator

from app.core.contracts.task_operations import OperationDefinition, OperationRegistry
from app.core.contracts.task_operations.snapshot import FileInput, WaitingDecision, capture_input
from app.core.contracts.task_operations.submission import TrustedContext
from tests.task_operations.evidence import rejected


class Input(BaseModel):
    texts: list[str]
    limit: int = 10


SCOPE = TrustedContext(
    operation_key="extract", operation_version=1, target="draft", expected_revision="r7",
    tenant_id="a", user_id="b", source="editor",
)
REQUEST = {
    "operation_key": "extract", "operation_version": 1, "task_type": "single",
    "request_id": "req", "payload": {"texts": ["original"]},
}


def registry_for(received: list[Input]) -> OperationRegistry:
    def extract(data: Input) -> int:
        received.append(data)
        return data.limit

    return OperationRegistry([OperationDefinition("extract", 1, Input, extract)])


def test_intent_excludes_server_resolution_and_request_id() -> None:
    received: list[Input] = []
    registry = registry_for(received)
    actual = {"texts": ["resolved"], "limit": 3}
    first = capture_input(registry, SCOPE, REQUEST, actual)
    second = capture_input(registry, SCOPE, REQUEST | {"request_id": "other"},
                           actual | {"limit": 4})
    third = capture_input(registry, SCOPE, REQUEST | {"payload": {"texts": ["different"]}}, actual)
    assert first.intent == second.intent != third.intent
    assert first.parameters == third.parameters != second.parameters
    assert first.request_id == "req"
    assert received == []
    assert first.invoke(registry) == 3
    assert received == [Input(texts=["resolved"], limit=3)]


def test_snapshot_detaches_body_and_pins_file_position_and_revision() -> None:
    texts = ["before"]
    files = [FileInput(file_id="immutable-1", position="cover", index=0)]
    received: list[Input] = []
    registry = registry_for(received)
    request = REQUEST | {"payload": {"texts": texts}}
    snapshot = capture_input(registry, SCOPE, request, {"texts": texts}, files=files)
    texts.clear()
    files[0] = FileInput(file_id="same-name-new-id", position="cover", index=0)
    assert snapshot.context.expected_revision == "r7"
    assert snapshot.files == (FileInput(file_id="immutable-1", position="cover", index=0),)
    assert snapshot.invoke(registry) == 10
    assert received == [Input(texts=["before"])]


def test_only_original_wait_accepts_a_scoped_decision() -> None:
    registry = registry_for([])
    waiting = WaitingDecision(wait_id="w1", choices=("keep", "skip"))
    original = capture_input(registry, SCOPE, REQUEST, {"texts": ["before"]}, waiting=waiting)
    for wait_id, choice in (("w2", "keep"), ("w1", "expand")):
        with rejected(ValueError, match="outside_wait"):
            original.supplement(wait_id, choice, source="approval-4")
    with rejected(ValueError, match="invalid_source"):
        original.supplement("w1", "keep", source=" ")
    updated = original.supplement("w1", "keep", source="approval-4")
    assert updated.decision == ("w1", "keep", "approval-4")
    assert original.decision is None
    assert updated.context == SCOPE
    assert updated.intent == original.intent
    assert updated.parameters == original.parameters
    with rejected(ValueError, match="outside_wait"):
        updated.supplement("w1", "skip", source="approval-5")


def test_ambiguous_file_locations_are_rejected() -> None:
    files = [FileInput(file_id=item, position="cover", index=0) for item in ("a", "b")]
    with rejected(ValueError, match="duplicate_file_position"):
        capture_input(registry_for([]), SCOPE, REQUEST, {"texts": ["ok"]}, files=files)


@pytest.mark.parametrize("bad", [{"texts": [2]}, {"texts": ["ok"], "api_key": "secret"}])
def test_resolved_input_cannot_bypass_validation(bad: dict[str, object]) -> None:
    received: list[Input] = []
    with rejected(ValueError, match="invalid_input|invalid_submission"):
        capture_input(registry_for(received), SCOPE, REQUEST, bad)
    assert not received


class Position(BaseModel):
    offset: int = Field(alias="externalOffset")
    slot: int = Field(default=0, exclude=True)

    @field_validator("offset")
    @classmethod
    def zero_based(cls, value: int) -> int:
        return value - 1


def test_snapshot_preserves_resolved_position_on_each_call() -> None:
    seen: list[Position] = []
    registry = OperationRegistry([OperationDefinition("extract", 1, Position, seen.append)])
    payload = {"externalOffset": 3, "slot": 2}
    snapshot = capture_input(registry, SCOPE, REQUEST | {"payload": payload}, payload)
    snapshot.invoke(registry)
    snapshot.invoke(registry)
    assert [(item.offset, item.slot) for item in seen] == [(2, 2), (2, 2)]


def test_instance_and_mapping_outputs_preserve_the_same_position() -> None:
    for result in (Position(externalOffset=3, slot=2), {"externalOffset": 3, "slot": 2}):
        registry = OperationRegistry([OperationDefinition(
            "extract", 1, Input, lambda _, value=result: value, output_model=Position,
        )])
        output = registry.invoke("extract", 1, {"texts": []})
        assert isinstance(output, Position)
        assert (output.offset, output.slot) == (2, 2)


def test_bare_models_cannot_be_assembled() -> None:
    with rejected(ValueError, match="invalid_input_model: extract@1"):
        OperationRegistry([OperationDefinition("extract", 1, BaseModel, lambda _: None)])
    with rejected(ValueError, match="invalid_output_model: extract@1"):
        OperationRegistry([OperationDefinition("extract", 1, Input, lambda _: None, output_model=BaseModel)])


def test_invalid_model_instance_is_not_delivered() -> None:
    broken = Input.model_construct(texts=[42])
    registry = OperationRegistry([OperationDefinition(
        "extract", 1, Input, lambda _: broken, output_model=Input,
    )])
    with rejected(ValueError, match="invalid_output"):
        registry.invoke("extract", 1, {"texts": []})


def test_changed_defaults_refuse_snapshot_before_execution() -> None:
    seen: list[Input] = []
    registry = registry_for(seen)
    snapshot = capture_input(registry, SCOPE, REQUEST, {"texts": ["original"]})

    class Changed(Input):
        limit: int = 11

    changed = OperationRegistry([OperationDefinition("extract", 1, Changed, seen.append)])
    with rejected(ValueError, match="snapshot_mismatch"):
        snapshot.invoke(changed)
    assert seen == []


def test_nested_invalid_instance_is_rejected() -> None:
    class Result(BaseModel):
        item: Input

    broken = Result(item=Input.model_construct(texts=[42]))
    registry = OperationRegistry([OperationDefinition(
        "extract", 1, Input, lambda _: broken, output_model=Result,
    )])
    with rejected(ValueError, match="invalid_output"):
        registry.invoke("extract", 1, {"texts": []})


def test_excluded_default_drift_refuses_execution() -> None:
    class Changed(Position):
        slot: int = Field(default=1, exclude=True)

    seen: list[Position] = []
    payload = {"externalOffset": 3}
    registry = OperationRegistry([OperationDefinition("extract", 1, Position, seen.append)])
    snapshot = capture_input(registry, SCOPE, REQUEST | {"payload": payload}, payload)
    changed = OperationRegistry([OperationDefinition("extract", 1, Changed, seen.append)])
    with rejected(ValueError, match="snapshot_mismatch"):
        snapshot.invoke(changed)
    assert seen == []


def test_equal_numeric_value_cannot_change_snapshot_type() -> None:
    class Original(Input):
        limit: int | bool = 1

    class Changed(Input):
        limit: int | bool = True

    seen: list[Input] = []
    initial = OperationRegistry([OperationDefinition("extract", 1, Original, seen.append)])
    snapshot = capture_input(initial, SCOPE, REQUEST, {"texts": ["original"]})
    changed = OperationRegistry([OperationDefinition("extract", 1, Changed, seen.append)])
    with rejected(ValueError, match="snapshot_mismatch"):
        snapshot.invoke(changed)
    assert seen == []
