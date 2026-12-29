"""D-04 仅核对受理事实和允许动作，任何路径都不实际执行。"""

from dataclasses import replace

import pytest
from pydantic import BaseModel

from app.core.contracts.task_operations import OperationDefinition, OperationRegistry
from app.core.contracts.task_operations.recovery import AcceptedTask, Receipt
from app.core.contracts.task_operations.snapshot import capture_input
from app.core.contracts.task_operations.submission import TrustedContext
from tests.task_operations.evidence import rejected


class Input(BaseModel):
    text: str


def unexpected(_: Input) -> None:
    pytest.fail("unexpected execution")


def unexpected_resume(_: str) -> None:
    pytest.fail("unexpected resume")


OLD = OperationDefinition("edit", 1, Input, unexpected, actions={"resume": unexpected_resume})
NEW = OperationDefinition("edit", 2, Input, unexpected)
BOTH = OperationRegistry([NEW, OLD])
SCOPE = TrustedContext(
    operation_key="edit", operation_version=1, target="draft",
    tenant_id="a", user_id="b", source="editor",
)
REQUEST = {
    "operation_key": "edit", "operation_version": 1, "task_type": "single",
    "request_id": "req", "payload": {"text": "original"},
}
SNAPSHOT = capture_input(BOTH, SCOPE, REQUEST, {"text": "resolved"})
RECEIPT = Receipt("task", "req", "receipt")
TASK = AcceptedTask(RECEIPT, SNAPSHOT, "root")


def test_replay_checks_original_intent_and_scope_without_executable_version() -> None:
    assert TASK.find("req") is RECEIPT
    assert TASK.replay(SCOPE, REQUEST) is RECEIPT
    with rejected(ValueError, match="unknown_request"):
        TASK.find("other")
    with rejected(ValueError, match="intent_conflict"):
        TASK.replay(SCOPE, REQUEST | {"payload": {"text": "resolved"}})
    with rejected(ValueError, match="intent_conflict"):
        TASK.replay(SCOPE.model_copy(update={"tenant_id": "other"}), REQUEST)


def test_continue_only_with_original_basis_and_action_approval() -> None:
    resumed = TASK.resume(BOTH, approved=True)
    assert resumed.task_id == "task"
    assert resumed.snapshot is SNAPSHOT
    assert resumed.usage_root == "root"
    retry = TASK.retry(BOTH, "new-task", approved=True)
    assert retry.task_id == "new-task"
    assert retry.retry_of_task_id == "task"
    assert retry.snapshot is SNAPSHOT
    assert retry.usage_root == "root"
    with rejected(ValueError, match="new_task_required"):
        TASK.retry(BOTH, "task", approved=True)


@pytest.mark.parametrize("task,registry,approved,error", [
    (replace(TASK, snapshot=None), BOTH, True, "missing_original_basis"),
    (TASK, OperationRegistry([NEW]), True, "unsupported_version"),
    (TASK, BOTH, False, "action_denied"),
])
def test_denied_continuation_preserves_history(task, registry, approved, error) -> None:
    with rejected(ValueError, match=error):
        task.resume(registry, approved=approved)
    with rejected(ValueError, match=error):
        task.retry(registry, "new-task", approved=approved)
    assert task.find("req") is RECEIPT


def test_redo_requires_fresh_authorization_and_new_intent() -> None:
    scope = SCOPE.model_copy(update={"operation_version": 2, "source": "new display"})
    request = REQUEST | {"request_id": "other", "operation_version": 2}
    current = OperationRegistry([NEW])
    unchanged = capture_input(current, scope, request, {"text": "new resolution"})
    with rejected(ValueError, match="new_intent_required"):
        TASK.redo(current, "new", unchanged, approved=True)
    changed = capture_input(current, scope, request | {"payload": {"text": "edited"}},
                            {"text": "resolved"})
    with rejected(ValueError, match="action_denied"):
        TASK.redo(current, "new", changed, approved=False)
    with rejected(ValueError, match="new_request_required"):
        TASK.redo(current, "new", replace(changed, request_id="req"), approved=True)
    plan = TASK.redo(current, "new", changed, approved=True)
    assert plan.task_id == "new"
    assert plan.snapshot is changed
    assert plan.retry_of_task_id is None
    assert plan.usage_root is None


def test_resume_requires_original_version_capability():
    registry = OperationRegistry([replace(OLD, actions={}), replace(NEW, actions={"resume": unexpected_resume})])
    with rejected(ValueError, match="unsupported_action: resume"):
        TASK.resume(registry, approved=True)
    assert TASK.retry(registry, "other", approved=True).snapshot is SNAPSHOT
