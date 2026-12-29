"""D-01、D-02、E-01 可信受理与普通执行器之间的数据交接。"""

import pytest
from pydantic import BaseModel, Field

from app.core.contracts.task_operations import OperationDefinition, OperationRegistry
from app.core.contracts.task_operations.submission import TrustedContext, invoke_submission
from tests.task_operations.evidence import rejected


class Content(BaseModel):
    text: str
    details: dict[str, object] = Field(default_factory=dict)


CONTEXT = TrustedContext(
    tenant_id="t1", user_id="u1", source="editor", project_id="p1",
    target="chapter/3", expected_revision="r4", operation_key="measure", operation_version=2,
)
REQUEST = {
    "task_type": "single", "request_id": "req-1", "operation_key": "measure",
    "operation_version": 2, "payload": {"text": "星光"},
}


def registry_for(actions: list[object]) -> OperationRegistry:
    def measure(data: Content) -> int:
        actions.extend([data, "submit", "deliver"])
        return len(data.text)

    return OperationRegistry([OperationDefinition("measure", 2, Content, measure)])


def test_only_business_input_reaches_executor() -> None:
    actions: list[object] = []
    assert invoke_submission(registry_for(actions), CONTEXT, REQUEST) == 2
    assert actions == [Content(text="星光"), "submit", "deliver"]


@pytest.mark.parametrize(("change", "reason"), [
    ({"task_type": "measure"}, "task_type"),
    ({"request_id": "  "}, "request_id"),
    ({"operation_version": True}, "operation_version"),
    ({"operation_version": "2"}, "operation_version"),
    ({"operation_version": 1}, "unauthorized_operation"),
    ({"operation_key": "other"}, "unauthorized_operation"),
    ({"agent_output_version": 2}, "extra_forbidden"),
    ({"tenant_id": "private"}, "extra_forbidden"),
    ({"target": "private"}, "extra_forbidden"),
    ({"payload": {}}, "invalid_input: missing"),
])
def test_invalid_submission_stops_before_actions(change: dict[str, object], reason: str) -> None:
    actions: list[object] = []
    with rejected(ValueError, match=reason) as rejection:
        invoke_submission(registry_for(actions), CONTEXT, REQUEST | change)
    assert "private" not in str(rejection.value)
    assert actions == []


@pytest.mark.parametrize("injected", [
    {"handler": registry_for}, {"entity": Content(text="private")},
    {"executable_path": "/private/bin/job"}, {"apiKey": "private"},
    {"user_id": "private"}, {"target": "private"}, {"expected_revision": "r5"},
    {"execution_token": "private"}, {"allowed_actions": ["write"]}, {"settled_usage": 0},
    {"intelligent_operation_id": "private"},
])
def test_untyped_nested_data_cannot_supply_authority_or_code(injected: dict[str, object]) -> None:
    actions: list[object] = []
    payload = {"text": "星光", "details": {"items": [injected]}}
    with rejected(ValueError, match="payload") as rejection:
        invoke_submission(registry_for(actions), CONTEXT, REQUEST | {"payload": payload})
    assert "private" not in str(rejection.value)
    assert actions == []


def test_same_request_does_not_merge_different_scopes_or_expose_internal_fields() -> None:
    actions: list[object] = []
    registry = registry_for(actions)
    for context in (
        CONTEXT,
        CONTEXT.model_copy(update={"user_id": "u2"}),
        CONTEXT.model_copy(update={"target": "chapter/4"}),
    ):
        assert invoke_submission(registry, context, REQUEST) == 2
    assert actions == [Content(text="星光"), "submit", "deliver"] * 3


def test_non_json_number_cannot_enter_snapshot() -> None:
    actions: list[object] = []
    payload = {"text": "星光", "details": {"count": float("inf")}}
    with rejected(ValueError, match="payload"):
        invoke_submission(registry_for(actions), CONTEXT, REQUEST | {"payload": payload})
    assert actions == []


def test_business_schema_can_allow_empty_text() -> None:
    actions: list[object] = []
    request = REQUEST | {"payload": {"text": ""}}
    assert invoke_submission(registry_for(actions), CONTEXT, request) == 0
