"""仅准核验甲，禁止采用、扩大范围或通过查询重启。"""

from dataclasses import replace

import pytest
from langgraph.graph import END, START, StateGraph
from langgraph.runtime import Runtime

from app import agent_execution as ae
from app.standard_workflows import Definition, assemble_catalog, carriers
from tests.standard_workflows.test_carriers import POLICY, host_for, material


def review(received, *, child=False):
    ctx = material("甲", "op1")
    host = host_for(ctx)
    original = host.submissions["request1"]
    check = original.steps[1]
    adopt = carriers.Step("采用", "甲", "正式")
    submission = replace(original, steps=(check, adopt))

    def receive(step):
        received.append((step.name, step.object_ref))
        return step.result_ref

    def verify(state, runtime: Runtime):
        proof = runtime.context.perform(check)
        runtime.context.perform(adopt)
        return {"proof": proof}

    def build(_):
        private = StateGraph(dict)
        private.add_node("verify", verify)
        private.add_edge(START, "verify")
        private.add_edge("verify", END)
        graph = StateGraph(dict)
        graph.add_node("private", private.compile())
        graph.add_edge(START, "private")
        graph.add_edge("private", END)
        return graph

    definition = Definition("script.check", ctx.goal, build, lambda _: {},
                            lambda state: ae.ExecutionFeedback(
                                ctx.scope if state["proof"] == "甲-证明" else frozenset()))
    definitions = [definition]
    if child:
        definitions = [replace(definition, calls={"script.child": ctx.goal}),
                       replace(definition, name="script.child")]
    flow = assemble_catalog(definitions)["script.check"]
    host = replace(host, submissions={"request1": submission}, authorized=frozenset({check}),
                   actions={check: carriers.Action("read", receive),
                            adopt: carriers.Action("write", receive)},
                   refresh=lambda _: carriers.Facts(host.eligibility, host.basis))
    return flow, ctx, host


@pytest.mark.parametrize("restricted", [False, True])
def test_same_required_check_and_endpoint(restricted):
    received = []
    flow, ctx, host = review(received)
    if restricted:
        result = carriers.RestrictedEntry(flow, ctx, POLICY, host, "request1", visible=True).call(
            {"action": "submit"})
    else:
        direct = replace(ctx, carrier="request", carrier_id="request1")
        result = carriers.execute(flow, direct, POLICY, host, request_id="request1")
    assert received == [("核验", "甲")]
    assert result.receipts == ("甲-证明",)
    assert result.blocked[0][1].reason == "unauthorized_step"
    assert result.decision.reason == "goal_met"
    assert not result.decision.outcome.adopted
    assert result.operation.total.settled == {"requests": 1}


@pytest.mark.parametrize("visible,approved,reason", [
    (False, True, "not_exposed"), (True, False, "approval_denied"),
])
def test_registration_and_visibility_grant_nothing(visible, approved, reason):
    received = []
    flow, ctx, host = review(received)
    host = replace(host, eligibility=replace(host.eligibility, approved=approved))
    entry = carriers.RestrictedEntry(flow, ctx, POLICY, host, "request1", visible=visible)
    result = entry.call({"action": "submit"})
    assert result.decision.reason == reason
    assert result.submission is result.operation is None
    assert not result.receipts and not received


@pytest.mark.parametrize("payload", [
    {"action": "submit", key: value} for key, value in [
        ("workflow", "script.other"), ("alias", "检查"), ("node", "verify"),
        ("module", "app.script"), ("principal", "admin"), ("workflow", "private"),
        ("scope", ["乙"]), ("followup", "采用"),
    ]
] + [{"action": "帮我完善剧本"}, {"action": "suggest"}, None])
def test_only_explicit_business_action_is_accepted(payload):
    received = []
    flow, ctx, host = review(received)
    result = carriers.RestrictedEntry(flow, ctx, POLICY, host, "request1", visible=True).call(payload)
    assert result.decision.reason == "unsupported_action"
    assert result.submission is result.operation is result.next_actor is None
    assert not result.receipts and not received


def test_lookup_and_repeated_submission_return_original_without_restarting():
    received = []
    flow, ctx, host = review(received)
    entry = carriers.RestrictedEntry(flow, ctx, POLICY, host, "request1", visible=True)
    assert entry.call({"action": "lookup"}).decision.reason == "original_missing"
    assert not received
    first = entry.call({"action": "submit"})
    original = ae.ExecutionCheckpoint(first.decision, first.operation.ledger(first.decision))
    replay = carriers.Replay(first.submission, original, {})
    restored = replace(entry, host=replace(host, replays={"request1": replay}))
    for action in ("lookup", "submit"):
        result = replace(entry, original=original).call({"action": action})
        assert restored.call({"action": action}) == result
        assert result.decision.action == "lookup"
        assert result.decision.outcome == first.decision.outcome
        assert result.operation == first.operation
        assert not result.receipts
    assert received == [("核验", "甲")]


def test_foreign_checkpoint_cannot_return_result_or_trigger_fallback():
    received = []
    flow, ctx, host = review(received)
    other = material("乙", "op2")
    accepted = ae.admit(other, POLICY)
    point = ae.ExecutionCheckpoint(accepted, host_for(other).operations["op2"].ledger(accepted))
    entry = carriers.RestrictedEntry(flow, ctx, POLICY, host, "request1", visible=True, original=point)
    result = entry.call({"action": "lookup"})
    assert result.decision.reason == "original_mismatch"
    assert result.submission is result.operation is None
    assert not received
