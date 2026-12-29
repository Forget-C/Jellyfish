"""通过单项提交入口验证本轮受限反馈。"""

from dataclasses import replace

import pytest
from pydantic import BaseModel

from app.core.contracts.task_operations import OperationDefinition, OperationRegistry
from app.core.contracts.task_operations.feedback import Claim, FeedbackBinding, Stage
from app.core.contracts.task_operations.submission import TrustedContext, invoke_submission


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

    with pytest.raises(ValueError, match="feedback_denied"):
        invoke(execute, FeedbackBinding(CLAIM, lambda: current, lambda _, e: received.append(e)))
    assert received == [Stage("running")]


@pytest.mark.parametrize("claim", [
    replace(CLAIM, request_id="another"),
    replace(CLAIM, context=CONTEXT.model_copy(update={"target": "another"})),
    replace(CLAIM, allowed=frozenset()),
])
def test_wrong_binding_never_enters_executor(claim):
    calls = []
    with pytest.raises(ValueError, match="feedback_denied"):
        invoke(lambda *_: calls.append("ran"), FeedbackBinding(claim, lambda: claim, lambda *_: None))
    assert not calls


@pytest.mark.parametrize("value", ["completed", {"status": "failed"}, "commit"])
def test_stage_cannot_write_status_or_arbitrary_fields(value):
    received = []
    with pytest.raises(ValueError, match="invalid_stage"):
        invoke(lambda _, feedback: feedback.stage(value),
               FeedbackBinding(CLAIM, lambda: CLAIM, lambda _, e: received.append(e)))
    assert not received


def test_lifecycle_actions_cannot_be_declared():
    with pytest.raises(ValueError, match="invalid_feedback"):
        OperationDefinition("copy", 1, Input, lambda *_: None, feedback=frozenset({"finish"}))


def test_claim_requires_a_distinct_round_identifier():
    with pytest.raises(ValueError, match="invalid_claim"):
        replace(CLAIM, round_id=" ")


def test_api_and_worker_agree_on_feedback():
    api = OperationDefinition("copy", 1, Input, lambda data: data)
    worker = OperationDefinition("copy", 1, Input, lambda data, _: data, feedback=frozenset({"stage"}))
    with pytest.raises(ValueError, match="capability_mismatch: copy@1 feedback"):
        OperationRegistry.assemble_pair([api], [worker])
