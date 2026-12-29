"""真实调用后，由任务侧提供首次转换事实。"""

from collections.abc import Awaitable, Iterator
from dataclasses import replace

import pytest
from pydantic import BaseModel, RootModel

from app.core.contracts.task_operations import OperationDefinition, OperationRegistry
from app.core.contracts.task_operations.definition import ReportedFailure
from app.core.contracts.task_operations.delivery import Delivery
from app.core.contracts.task_operations.feedback import Claim, FeedbackBinding
from app.core.contracts.task_operations.remote import RemoteReceipt
from app.core.contracts.task_operations.submission import TrustedContext
from tests.task_operations.evidence import rejected


class Input(BaseModel):
    text: str


CONTEXT = TrustedContext(
    tenant_id="tenant", user_id="member", source="editor", target="draft",
    operation_key="copy", operation_version=1, expected_revision="r1",
)
REQUEST: dict[str, object] = dict(task_type="single", request_id="request", operation_key="copy",
               operation_version=1, payload={"text": "hello"})
CLAIM = Claim(CONTEXT, "request", "worker", "round-1", frozenset({"deliver", "cleanup"}))


def run(delivery, execute=lambda data: data.text.upper(), request=REQUEST):
    registry = OperationRegistry([OperationDefinition("copy", 1, Input, execute)])
    return delivery.invoke(registry, CONTEXT, request)


def test_only_first_transition_applies_candidate_and_requests_followup():
    received = []
    transitions = iter([CLAIM, None])

    def accept(target, result):
        received.extend([(target, result), "followup"])

    delivery = Delivery(
        FeedbackBinding(CLAIM, lambda: CLAIM, lambda *_: None),
        lambda claim, action: next(transitions), deliver=accept,
    )
    assert run(delivery) == "HELLO"
    assert run(delivery) == "HELLO"
    assert received == [("draft", "HELLO"), "followup"]


@pytest.mark.parametrize("approved", [
    replace(CLAIM, context=CONTEXT.model_copy(update={"target": "other"})),
    replace(CLAIM, context=CONTEXT.model_copy(update={"expected_revision": "r2"})),
    replace(CLAIM, request_id="another"),
    None,
])
def test_invalid_target_or_conflict_preserves_independent_result(approved):
    saved: list[object] = ["independent"]
    delivery = Delivery(
        FeedbackBinding(CLAIM, lambda: CLAIM, lambda *_: None),
        lambda *_: approved, deliver=lambda _, result: saved.append(result),
    )
    assert run(delivery) == "HELLO"
    assert saved == ["independent"]


@pytest.mark.parametrize("claim", [CLAIM, replace(CLAIM, allowed=frozenset())])
def test_reclaim_or_missing_permission_denies_delivery(claim):
    current = claim
    received = []

    def execute(data):
        nonlocal current
        if claim == CLAIM:
            current = replace(claim, round_id="round-2")
        return data.text

    delivery = Delivery(
        FeedbackBinding(claim, lambda: current, lambda *_: None),
        lambda *_: claim, deliver=lambda _, result: received.append(result),
    )
    with rejected(ValueError, match="feedback_denied"):
        run(delivery, execute)
    assert not received


def test_failure_only_cleans_up_once_and_invalid_input_never_requests_transition():
    received = []
    transitions = iter([CLAIM, None])

    def approve(claim, action):
        assert action == "cleanup"
        return next(transitions)

    delivery = Delivery(
        FeedbackBinding(CLAIM, lambda: CLAIM, lambda *_: None),
        approve, deliver=lambda *_: pytest.fail("unexpected delivery"), cleanup=received.append,
    )
    with rejected(ValueError, match="invalid_input"):
        run(delivery, request={**REQUEST, "payload": {}})
    for _ in range(2):
        with rejected(ValueError, match="reported_failure"):
            run(delivery, lambda _: ReportedFailure())
    assert received == ["draft"]


def test_approval_cannot_keep_expired_authority_alive():
    current = CLAIM
    received = []

    def approve(claim, action):
        nonlocal current
        current = None
        return claim

    delivery = Delivery(
        FeedbackBinding(CLAIM, lambda: current, lambda *_: None),
        approve, deliver=lambda _, result: received.append(result),
    )
    with rejected(ValueError, match="feedback_denied"):
        run(delivery)
    assert not received


def test_ordinary_return_does_not_request_any_transition():
    delivery = Delivery(
        FeedbackBinding(CLAIM, lambda: CLAIM, lambda *_: None),
        lambda *_: pytest.fail("unexpected transition"),
    )
    assert run(delivery) == "HELLO"


@pytest.mark.asyncio
@pytest.mark.parametrize("case", ["valid", "reported", "exception", "invalid"])
async def test_async_delivery_waits_for_validated_output(case: str) -> None:
    events: list[object] = []

    async def execute(data: Input) -> object:
        events.append(data.text)
        if case == "reported":
            return ReportedFailure()
        if case == "exception":
            raise RuntimeError("private")
        return {"text": data.text} if case == "valid" else {}

    registry = OperationRegistry([
        OperationDefinition("copy", 1, Input, execute, call_mode="async", output_model=Input),
    ])
    delivery = Delivery(
        FeedbackBinding(CLAIM, lambda: CLAIM, lambda *_: None),
        lambda claim, action: events.append(action) or claim,
        deliver=lambda _, result: events.append(result), cleanup=events.append,
    )
    pending = delivery.invoke(registry, CONTEXT, REQUEST)
    assert events == []
    assert isinstance(pending, Awaitable)
    if case == "valid":
        assert await pending == Input(text="hello")
        assert events == ["hello", "deliver", Input(text="hello")]
    else:
        reason = {"reported": "reported_failure", "exception": "execution_exception",
                  "invalid": "invalid_output"}[case]
        with rejected(ValueError, match=reason):
            await pending
        assert events == ["hello", "cleanup", "draft"]


def test_stream_has_no_final_delivery():
    events: list[object] = []

    def execute(data: Input) -> Iterator[str]:
        events.append(data.text)
        return iter(data.text)

    delivery = Delivery(
        FeedbackBinding(CLAIM, lambda: CLAIM, lambda *_: None),
        lambda claim, action: events.append(action) or claim,
        deliver=lambda _, result: events.append(result),
    )
    stream = OperationDefinition("copy", 1, Input, execute, return_mode="incremental")
    with rejected(ValueError, match="incremental_output_model"):
        replace(stream, output_model=Input)
    with rejected(ValueError, match="incremental_delivery"):
        delivery.invoke(OperationRegistry([stream]), CONTEXT, REQUEST)
    assert events == []
    with rejected(ValueError, match="invalid_output"):
        delivery.invoke(OperationRegistry([replace(stream, return_mode="once")]), CONTEXT, REQUEST)
    assert events == ["hello"]


def test_remote_receipts_never_request_delivery():
    events: list[object] = []
    delivery = Delivery(
        FeedbackBinding(CLAIM, lambda: CLAIM, lambda *_: None),
        lambda claim, action: events.append(action) or claim,
        deliver=lambda _, result: events.append(result),
    )
    for receipt in (
        RemoteReceipt("req", "unsent"), RemoteReceipt("req", "unknown"),
        RemoteReceipt("req", "accepted", "job"), RemoteReceipt("req", "waiting", "job"),
        RemoteReceipt("req", "result", "job", "ref"), RemoteReceipt("req", "failed"),
    ):
        operation = OperationDefinition("copy", 1, Input, lambda _, value=receipt: value,
                                        provider_mode="remote")
        assert delivery.invoke(OperationRegistry([operation]), CONTEXT, REQUEST) is receipt
    assert events == []


@pytest.mark.asyncio
@pytest.mark.parametrize("mode", ["sync", "async"])
@pytest.mark.parametrize("model", [Input, RootModel[RemoteReceipt]], ids=["input", "root"])
async def test_receipt_precedes_final_model(mode, model):
    events: list[object] = []
    delivery = Delivery(
        FeedbackBinding(CLAIM, lambda: CLAIM, lambda *_: None),
        lambda claim, action: events.append(action) or claim,
        deliver=lambda _, result: events.append(result), cleanup=events.append,
    )
    for receipt in (RemoteReceipt("req", "unknown"), RemoteReceipt("req", "accepted", "job")):
        async def execute(_: Input, value=receipt):
            return value

        operation = OperationDefinition(
            "copy", 1, Input, execute if mode == "async" else lambda _, value=receipt: value,
            call_mode=mode, provider_mode="remote", output_model=model,
        )
        result = delivery.invoke(OperationRegistry([operation]), CONTEXT, REQUEST)
        if mode == "async":
            assert isinstance(result, Awaitable)
            result = await result
        assert result is receipt
        assert events == []
