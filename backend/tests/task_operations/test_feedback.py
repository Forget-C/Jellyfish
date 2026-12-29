"""通过单项提交入口验证本轮受限反馈。"""

from dataclasses import replace

import pytest
from pydantic import BaseModel

from app.core.contracts.task_operations import OperationDefinition, OperationRegistry
from app.core.contracts.task_operations.feedback import Claim, FeedbackBinding, Stage
from app.core.contracts.task_operations.submission import TrustedContext, invoke_submission
from tests.task_operations.evidence import rejected


class Input(BaseModel):
    text: str


CONTEXT = TrustedContext(
    tenant_id="tenant", user_id="member", source="editor", target="draft",
    operation_key="copy", operation_version=1,
)
REQUEST = dict(task_type="single", request_id="request", operation_key="copy",
               operation_version=1, payload={"text": "hello"})
CLAIM = Claim(CONTEXT, "request", "worker", "round-1", frozenset({"stage"}))


def invoke(execute, binding):
    definition = OperationDefinition("copy", 1, Input, execute, feedback=frozenset({"stage"}))
    return invoke_submission(OperationRegistry([definition]), CONTEXT, REQUEST, feedback=binding)


def test_only_validated_input_and_narrow_stage_callback_reach_executor():
    received = []

    def execute(data, feedback):
        assert isinstance(data, Input)
        assert {name for name in dir(feedback) if not name.startswith("_")} == {"stage"}
        feedback.stage("running")
        return data.text

    binding = FeedbackBinding(CLAIM, lambda: CLAIM, lambda claim, event: received.append((claim, event)))
    assert invoke(execute, binding) == "hello"
    assert received == [(CLAIM, Stage("running"))]


@pytest.mark.parametrize("changed", [
    replace(CLAIM, round_id="round-2"),
    replace(CLAIM, worker_id="another"),
    replace(CLAIM, context=CONTEXT.model_copy(update={"target": "other"})),
    replace(CLAIM, allowed=frozenset()),
    None,
])
def test_lost_authority_rejects_before_receipt(changed):
    current = CLAIM
    received = []

    def execute(data, feedback):
        nonlocal current
        feedback.stage("running")
        current = changed
        feedback.stage("saving")

    with rejected(ValueError, match="feedback_denied"):
        invoke(execute, FeedbackBinding(CLAIM, lambda: current, lambda _, e: received.append(e)))
    assert received == [Stage("running")]


@pytest.mark.parametrize("claim", [
    replace(CLAIM, request_id="another"),
    replace(CLAIM, context=CONTEXT.model_copy(update={"target": "another"})),
    replace(CLAIM, allowed=frozenset()),
])
def test_wrong_binding_never_enters_executor(claim):
    calls = []
    with rejected(ValueError, match="feedback_denied"):
        invoke(lambda *_: calls.append("ran"), FeedbackBinding(claim, lambda: claim, lambda *_: None))
    assert not calls


@pytest.mark.parametrize("value", ["completed", {"status": "failed"}, "commit"])
def test_stage_cannot_write_status_or_arbitrary_fields(value):
    received = []
    with rejected(ValueError, match="invalid_stage"):
        invoke(lambda _, feedback: feedback.stage(value),
               FeedbackBinding(CLAIM, lambda: CLAIM, lambda _, e: received.append(e)))
    assert not received


def test_lifecycle_actions_cannot_be_declared():
    with rejected(ValueError, match="invalid_feedback"):
        OperationDefinition("copy", 1, Input, lambda *_: None, feedback=frozenset({"finish"}))


def test_claim_requires_a_distinct_round_identifier():
    with rejected(ValueError, match="invalid_claim"):
        replace(CLAIM, round_id=" ")


def test_api_and_worker_agree_on_feedback():
    api = OperationDefinition("copy", 1, Input, lambda data: data)
    worker = OperationDefinition("copy", 1, Input, lambda data, _: data, feedback=frozenset({"stage"}))
    with rejected(ValueError, match="capability_mismatch: copy@1 feedback"):
        OperationRegistry.assemble_pair([api], [worker])


def test_progress_and_body_are_separate_and_invalid_updates_are_not_received():
    from app.core.contracts.task_operations.feedback import Progress

    events = []
    actions = frozenset({"stage", "progress", "body"})
    claim = replace(CLAIM, allowed=actions)

    def execute(data, feedback):
        feedback.stage("running")
        feedback.progress(0)
        feedback.body(data.text)
        for value in (-1, 101, True, "50", {"private": "secret"}):
            with rejected(ValueError, match="invalid_progress"):
                feedback.progress(value)
        with rejected(ValueError, match="invalid_body"):
            feedback.body({"private": "secret"})
        assert events[-2:] == [(claim, Progress(0)), (claim, "hello")]
        feedback.stage("saving")
        feedback.progress(100)
        return "done"

    binding = FeedbackBinding(claim, lambda: claim, lambda c, e: events.append((c, e)),
                              receive_body=lambda c, text: events.append((c, text)))
    definition = OperationDefinition("copy", 1, Input, execute, feedback=actions)
    assert invoke_submission(OperationRegistry([definition]), CONTEXT, REQUEST, feedback=binding) == "done"
    assert events == [(claim, Stage("running")), (claim, Progress(0)), (claim, "hello"),
                      (claim, Stage("saving")), (claim, Progress(100))]


@pytest.mark.parametrize("case,reason", [
    ("input", "invalid_input"),
    ("reported", "reported_failure"),
    ("exception", "execution_exception"),
    ("output", "invalid_output"),
    ("success", None),
])
def test_failure_boundary_keeps_only_accepted_fragments(case, reason):
    from app.core.contracts.task_operations.definition import ReportedFailure

    events = []
    claim = replace(CLAIM, allowed=frozenset({"body"}))

    def execute(data, feedback):
        events.append("called")
        feedback.body(data.text)
        if case == "reported":
            return ReportedFailure()
        if case == "exception":
            raise ValueError("private")
        if case == "output":
            return {"text": "done", "private": "secret"}
        return {"text": "done"}

    definition = OperationDefinition("copy", 1, Input, execute, feedback=claim.allowed,
                                     output_model=Input)
    binding = FeedbackBinding(claim, lambda: claim, lambda *_: pytest.fail(),
                              receive_body=lambda _, text: events.append(text))
    request = dict(REQUEST, payload={} if case == "input" else REQUEST["payload"])

    def deliver():
        result = invoke_submission(OperationRegistry([definition]), CONTEXT, request, feedback=binding)
        events.append(result)

    if reason:
        with rejected(ValueError, match=reason) as error:
            deliver()
        assert "private" not in str(error.value)
        assert events == ([] if case == "input" else ["called", "hello"])
    else:
        deliver()
        assert events == ["called", "hello", Input(text="done")]


def test_body_permission_does_not_allow_progress_or_late_publication():
    claim = replace(CLAIM, allowed=frozenset({"body", "progress"}))
    current = claim
    received = []

    def execute(data, feedback):
        nonlocal current
        assert not hasattr(feedback, "progress")
        current = None
        feedback.body(data.text)

    binding = FeedbackBinding(claim, lambda: current, lambda *_: pytest.fail(),
                              receive_body=lambda _, text: received.append(text))
    definition = OperationDefinition("copy", 1, Input, execute, feedback=frozenset({"body"}))
    with rejected(ValueError, match="feedback_denied"):
        invoke_submission(OperationRegistry([definition]), CONTEXT, REQUEST, feedback=binding)
    assert received == []


def test_api_and_worker_agree_on_output_validation():
    definition = OperationDefinition("copy", 1, Input, lambda data: data)
    with rejected(ValueError, match="capability_mismatch: copy@1 output_model"):
        OperationRegistry.assemble_pair([definition], [replace(definition, output_model=Input)])


def test_only_approved_checkpoint_survives_invalid_updates():
    from app.core.contracts.task_operations.feedback import Checkpoint

    claim = replace(CLAIM, allowed=frozenset({"checkpoint"}))
    current = claim
    events = []
    saved = Checkpoint("basis-1", ("part-1",), ("part-1",))

    def execute(data, feedback):
        nonlocal current
        feedback.checkpoint(saved)
        with rejected(ValueError, match="feedback_denied"):
            feedback.checkpoint(replace(saved, completed=("private",)))
        for current in (replace(claim, round_id="old"),
                        replace(claim, context=CONTEXT.model_copy(update={"target": "other"}))):
            with rejected(ValueError, match="feedback_denied"):
                feedback.checkpoint(saved)
        raise RuntimeError("private")

    binding = FeedbackBinding(claim, lambda: current, lambda _, event: events.append(event),
                              checkpoints=(saved,))
    definition = OperationDefinition("copy", 1, Input, execute, feedback=claim.allowed)
    with rejected(ValueError, match="execution_exception"):
        invoke_submission(OperationRegistry([definition]), CONTEXT, REQUEST, feedback=binding)
    assert events == [saved]


@pytest.mark.parametrize("case", ["wait", "stale", "target", "private", "undeclared"])
def test_wait_returns_only_approved_original_work_without_delivery(case):
    from app.core.contracts.task_operations.feedback import Checkpoint, Waiting

    claim = replace(CLAIM, allowed=frozenset({"checkpoint", "wait"}))
    current = claim
    events = []
    saved = Checkpoint("basis-1", ("part-1",), ("part-1",))
    waiting = Waiting("request", saved, ("part-2",))

    def execute(data, feedback):
        nonlocal current
        feedback.checkpoint(saved)
        if case == "stale":
            current = None
        if case == "target":
            current = replace(claim, context=CONTEXT.model_copy(update={"target": "other"}))
        if case == "private":
            return replace(waiting, pending=("private",))
        return waiting

    binding = FeedbackBinding(claim, lambda: current, lambda _, event: events.append(event),
                              checkpoints=(saved,), waits=(waiting,))
    actions = claim.allowed - {"wait"} if case == "undeclared" else claim.allowed
    definition = OperationDefinition("copy", 1, Input, execute, feedback=actions, output_model=Input)

    def submit():
        return invoke_submission(OperationRegistry([definition]), CONTEXT, REQUEST, feedback=binding)

    if case == "wait":
        result = submit()
        assert isinstance(result, Waiting) and result == waiting
        assert result.continuation("request", "basis-1") == ("part-2",)
        with rejected(ValueError, match="basis_changed"):
            result.continuation("request", "basis-2")
        with rejected(ValueError, match="wrong_request"):
            result.continuation("other", "basis-1")
    else:
        with rejected(ValueError, match="feedback_denied"):
            submit()
    assert events == [saved]


def test_invalid_continuation_references_cannot_be_approved():
    from app.core.contracts.task_operations.feedback import Checkpoint, Waiting

    saved = Checkpoint("basis", ("first",))
    with rejected(ValueError, match="invalid_checkpoint"):
        replace(saved, retained=("unknown",))
    with rejected(ValueError, match="invalid_checkpoint"):
        replace(saved, basis=" ")
    invalid_ranges: tuple[object, ...] = ((), ("first",), ("",), ["mutable"])
    for pending in invalid_ranges:
        with rejected(ValueError, match="invalid_wait"):
            replace(Waiting("request", saved, ("second",)), pending=pending)
