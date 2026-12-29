"""F-01、F-02 以接收方的实际动作与引用核对远端事实。"""

import pytest
from pydantic import BaseModel

from app.core.contracts.task_operations import OperationDefinition, OperationRegistry
from app.core.contracts.task_operations.definition import Action, ActionHandler
from app.core.contracts.task_operations.remote import RemoteReceipt
from tests.task_operations.evidence import rejected

ACTIONS: tuple[Action, ...] = ("submit", "query", "poll", "cancel", "download")


class RemoteInput(BaseModel):
    """远端动作样本无需业务字段。"""


def remote(calls: list[tuple[str, str]], *, omit: Action | None = None):
    def receiver(action: Action) -> ActionHandler:
        return lambda ref: calls.append((action, ref))

    definition = OperationDefinition(
        "sample", 1, RemoteInput, lambda _: None, provider_mode="remote",
        actions={key: receiver(key) for key in ACTIONS if key != omit},
    )
    return OperationRegistry([definition]).lookup("sample", 1)


@pytest.mark.parametrize("supports_query", [True, False])
def test_unknown_can_only_verify_the_original_request(supports_query: bool) -> None:
    calls: list[tuple[str, str]] = []
    operation = remote(calls, omit=None if supports_query else "query")
    receipt = RemoteReceipt("original", "unknown")
    for action in ACTIONS:
        if action != "query":
            with rejected(ValueError, match="remote_action_denied"):
                receipt.invoke(operation, action, authorized=True)
    if supports_query:
        receipt.invoke(operation, "query", authorized=True)
    else:
        with rejected(ValueError, match="unsupported_action: query"):
            receipt.invoke(operation, "query", authorized=True)
    assert calls == ([("query", "original")] if supports_query else [])
    assert receipt == RemoteReceipt("original", "unknown")


@pytest.mark.parametrize(("receipt", "allowed"), [
    (RemoteReceipt("original", "unsent"), {"submit": "original"}),
    (RemoteReceipt("original", "accepted", "job"), {"poll": "job", "cancel": "job"}),
    (RemoteReceipt("original", "waiting", "job"), {"poll": "job", "cancel": "job"}),
    (RemoteReceipt("original", "result", "job", "file"), {"download": "file"}),
    (RemoteReceipt("original", "failed", "job"), {}),
])
def test_only_supported_authorized_actions_receive_matching_reference(
    receipt: RemoteReceipt, allowed: dict[str, str],
) -> None:
    calls: list[tuple[str, str]] = []
    operation = remote(calls)
    for action in ACTIONS:
        if action in allowed:
            with rejected(ValueError, match=f"unsupported_action: {action}"):
                receipt.invoke(remote(calls, omit=action), action, authorized=True)
            with rejected(ValueError, match="remote_action_denied"):
                receipt.invoke(operation, action, authorized=False)
            receipt.invoke(operation, action, authorized=True)
        else:
            with rejected(ValueError, match="remote_action_denied"):
                receipt.invoke(operation, action, authorized=True)
    assert calls == list(allowed.items())


@pytest.mark.parametrize(("original", "status", "job", "result"), [
    (" ", "unknown", None, None),
    ("x", "unsent", "job", None),
    ("x", "unknown", None, "file"),
    ("x", "accepted", None, None),
    ("x", "waiting", " ", None),
    ("x", "result", "job", None),
    ("x", "failed", "job", "file"),
    ("x", "other", None, None),
])
def test_invalid_receipt_is_rejected(original, status, job, result) -> None:
    with rejected(ValueError, match="invalid_remote_receipt"):
        RemoteReceipt(original, status, job, result)


def test_query_requires_remote_mode_and_current_permission() -> None:
    calls: list[tuple[str, str]] = []
    operation = remote(calls)
    direct = OperationDefinition(
        "sample", 1, RemoteInput, lambda _: None, actions=operation.actions,
    )
    receipt = RemoteReceipt("original", "unknown")
    with rejected(ValueError, match="remote_action_denied"):
        receipt.invoke(direct, "query", authorized=True)
    with rejected(ValueError, match="remote_action_denied"):
        receipt.invoke(operation, "query", authorized=False)
    assert calls == []
