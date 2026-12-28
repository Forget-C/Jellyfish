"""G-04 乙在旧任务外发，甲独立完成。只允许核对，禁止再次发送或采用。"""

from dataclasses import replace

import pytest
from langgraph.graph import END, START, StateGraph
from langgraph.runtime import Runtime

from app import agent_execution as ae
from app.standard_workflows import assemble, carriers as c
from tests.agent_execution.test_continuation import A, B, BASIS, CURRENT, NEXT, start


STEP = c.Step("重送", "乙", "稿")
FULL = ae.ExecutionFeedback(A | B, deliverable=A | B, agent_ended=True)


def run(point, op, events, *, resend=False, basis=BASIS, eligibility=CURRENT, feedback=FULL, latest=None,
        prior=True, kind="write", reviewed=frozenset()):
    def check(state, runtime: Runtime):
        events.append("核对甲")
        if resend:
            runtime.context.perform(STEP)
        return state

    graph = StateGraph(dict)
    graph.add_node("check", check)
    graph.add_edge(START, "check")
    graph.add_edge("check", END)
    flow = assemble("script.check", NEXT.goal, graph, prepare=lambda _: {"done": "甲"},
                    feedback=lambda _: feedback)
    submission = c.Submission(flow.name, "run", op.key, "op", "v1", (STEP,))
    host = c.Host({"id": submission}, {"op": op}, {}, eligibility, basis, "worker",
                  retained_feedback=feedback if prior else None,
                  actions={STEP: c.Action(kind, lambda _: events.append("重送") or "saved")},
                  authorized=frozenset({STEP}),
                  refresh=lambda _: c.Facts(replace(eligibility, scope=B, edit=True), basis,
                                            operation=latest, reviewed=reviewed))
    return c.execute(flow, NEXT, point.accepted.policy, host, request_id="id")


def test_refresh_blocks_write_before_receiver_and_preserves_unknown():
    point, latest = start("unknown")
    initial = ae.Operation(latest.key, "op", ae.BudgetLayer({"requests": 3}))
    events = []
    result = run(point, initial, events, resend=True, latest=latest)
    assert events == ["核对甲"]
    assert result.decision.reason == "ledger_conflict"
    assert result.pending_calls == (point.ledger.calls["model1"],)
    assert result.operation == latest and result.deliverable == A


def test_other_task_unknown_blocks_completion_and_preserves_independent_result():
    point, op = start("unknown")
    events = []
    result = run(point, op, events)
    assert events == ["核对甲"]
    assert result.decision.reason == "unknown" and result.decision.scope == B
    assert result.decision.outcome is None and result.operation == op
    assert result.pending_calls == (point.ledger.calls["model1"],)
    assert result.deliverable == A


def test_resend_for_affected_scope_is_never_received():
    point, op = start("unknown")
    events = []
    partial = ae.ExecutionFeedback(A, deliverable=A)
    result = run(point, op, events, resend=True, feedback=partial)
    assert events == ["核对甲"] and not result.receipts
    assert result.decision.reason == "unknown" and result.operation == op
    assert result.pending_calls and result.deliverable == A


@pytest.mark.parametrize("change,reason", [("changed", "basis_changed"), ("deleted", "target_deleted")])
def test_original_basis_only_preserves_independent_verified_work(change, reason):
    point, op = start("unknown")
    events = []
    result = run(point, op, events, basis=replace(BASIS, **{change: B}))
    assert not events and result.decision.reason == reason
    assert result.operation == op and result.pending_calls
    assert result.deliverable == A and result.decision.context.basis == "v1"


def test_whole_risk_and_late_settlement_require_fresh_verification():
    point, _ = start("unknown")
    work = point.accepted
    op = ae.Operation(ae.operation_key(work.context, "首轮"), "op", ae.BudgetLayer({"requests": 3}))
    ref = ae.CallRef("whole", "owner", "model", A | B)
    op = op.record(work, ref, "reserve", eligibility=CURRENT,
                   assignment=ae.Assignment.main(work, "main", frozenset())).operation
    op = op.record(work, ref, "unknown").operation
    partial = ae.ExecutionFeedback(A, deliverable=A)
    result = run(point, op, [], feedback=partial)
    assert result.decision.reason == "unknown" and not result.deliverable
    assert result.pending_calls[0].reserved == {"requests": 1}
    settled = op.record(work, ref, "saved").operation
    assert settled.total.settled == {"requests": 1} and not any(settled.total.reserved.values())
    events = []
    stale = run(point, settled, events, eligibility=replace(CURRENT, current_claim="new"))
    assert not events and not stale.decision.outcome and not stale.adoptions
    current = run(point, settled, events, feedback=partial)
    assert current.deliverable == A and not current.decision.outcome.goal_met
    assert not current.adoptions and not current.pending_calls
    assert run(point, settled, []).decision.outcome.goal_met


def test_multiple_carriers_keep_all_holds_and_unreviewed_local_receipt():
    point, op = start("unknown")
    work = ae.admit(NEXT, point.accepted.policy)
    ref = ae.CallRef("local", "owner", "model", A)
    op = op.record(work, ref, "reserve", eligibility=replace(CURRENT, scope=A),
                   assignment=ae.Assignment.main(work, "main", frozenset())).operation
    result = run(point, op, [])
    assert {r.ref.call_id for r in result.pending_calls} == {"local", "model1"}
    assert result.operation.total.reserved["requests"] == 2 and not result.deliverable
    op = op.record(work, ref, "saved").operation
    result = run(point, op, [])
    assert result.decision.reason == "received"
    assert not result.deliverable


@pytest.mark.parametrize("event", ["reserved", "unknown", "success"])
def test_local_switch_requires_review_before_completion(event):
    point, op = local_call(event)
    events = []
    result = run(point, op, events)
    assert events == ["核对甲"]
    assert result.decision.action == "verify" and result.decision.scope == B
    assert result.decision.outcome is None and not result.receipts
    assert result.operation == op
    assert result.deliverable == A


def local_call(event):
    point, prior = start()
    op = ae.Operation(prior.key, "op", ae.BudgetLayer({"requests": 3}))
    work = ae.admit(NEXT, point.accepted.policy)
    ref = ae.CallRef("first", "owner", "model", B)
    op = op.record(work, ref, "reserve", eligibility=replace(CURRENT, scope=B),
                   assignment=ae.Assignment.main(work, "main", frozenset())).operation
    if event != "reserved":
        op = op.record(work, ref, event).operation
    return point, op


@pytest.mark.parametrize("kind", ["write", "start_task"])
@pytest.mark.parametrize("event", ["success", "saved"])
def test_review_before_effect(kind, event):
    point, op = local_call(event)
    events = []
    result = run(point, op, events, resend=True, kind=kind)
    assert events == ["核对甲"] and not result.receipts
    assert result.decision.reason == "received" and result.deliverable == A
    original = op.ledger(ae.admit(NEXT, point.accepted.policy)).calls["first"].ref
    verified = run(point, op, [], resend=True, kind=kind, reviewed=frozenset({original}))
    assert verified.receipts == ("saved",)


@pytest.mark.parametrize("feedback", [FULL, ae.ExecutionFeedback(B, deliverable=B)])
def test_local_switch_excludes_deleted_object(feedback):
    point, op = local_call("saved")
    events = []
    result = run(point, op, events, basis=replace(BASIS, deleted=B), feedback=feedback)
    assert not events and not result.receipts
    assert result.decision.action == "stop" and result.decision.reason == "target_deleted"
    assert result.decision.scope == B and result.decision.outcome is None
    assert result.deliverable == feedback.deliverable - B


@pytest.mark.parametrize("event", ["reserved", "success"])
def test_local_switch_excludes_all_unreviewed_objects(event):
    point, op = local_call(event)
    work = ae.admit(NEXT, point.accepted.policy)
    ref = ae.CallRef("second", "owner", "model", A)
    op = op.record(work, ref, "reserve", eligibility=replace(CURRENT, scope=A),
                   assignment=ae.Assignment.main(work, "main", frozenset())).operation
    op = op.record(work, ref, "saved").operation
    events = []
    result = run(point, op, events)
    assert events == ["核对甲"]
    assert result.decision.action == "verify" and result.decision.scope == B
    assert not result.deliverable and not result.receipts and result.operation == op

    events.clear()
    deleted = run(point, op, events, basis=replace(BASIS, deleted=B))
    assert not events and deleted.decision.reason == "target_deleted"
    assert not deleted.deliverable and deleted.operation == op


def test_resend_keeps_verified_retained_scope_without_prior_feedback():
    point, op = start("unknown")
    events = []
    partial = ae.ExecutionFeedback(frozenset(), retained=A, deliverable=A)
    result = run(point, op, events, resend=True, feedback=partial, prior=False)
    assert events == ["核对甲"] and not result.receipts
    assert result.decision.reason == "unknown" and result.pending_calls
    assert result.deliverable == A
