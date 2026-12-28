"""G-05/F-06 同一原操作，按 S02e.1 裁决核对实际接收。"""

from dataclasses import replace

import pytest
from langgraph.graph import END, START, StateGraph
from langgraph.runtime import Runtime

from app import agent_execution as ae
from app.standard_workflows import assemble, carriers as c
from tests.agent_execution.test_continuation import (
    A, B, BASIS, CURRENT, FRESH, ISSUE, NEW, NEXT, OLD, RESULT, finish, start,
)

FIRST = c.Step("核对", "甲", "v2")
SECOND = c.Step("核对", "乙", "v2")
POLICY = ae.ExecutionPolicy(3, 1, 1)


def scenario(events, status="saved", coverage=B):
    point, op = start(status)
    old = c.Submission("check", "first", op.key, "op", "v1", (FIRST, SECOND))
    new = replace(old, execution_id="second", steps=(SECOND,))
    replay = c.Replay(old, finish(point), {}, absent=frozenset({SECOND}))

    def receive(step):
        events.append(step)
        return step.object_ref

    def advance(state, runtime: Runtime):
        for step in state["steps"]:
            runtime.context.perform(step)
        return state

    graph = StateGraph(dict)
    graph.add_node("advance", advance)
    graph.add_edge(START, "advance")
    graph.add_edge("advance", END)
    flow = assemble("check", "校对", graph,
                    prepare=lambda ctx: {"steps": old.steps if ctx.operation_id == "fresh" else new.steps},
                    feedback=lambda _: ae.ExecutionFeedback(coverage, deliverable=coverage))
    host = c.Host({"old": old, "new": new}, {"op": op}, {}, CURRENT, BASIS, "worker",
                  actions={step: c.Action("read", receive) for step in old.steps},
                  authorized=frozenset(old.steps), replays={"old": replay},
                  refresh=lambda step: c.Facts(replace(CURRENT, scope=frozenset({step.object_ref})), BASIS))
    return flow, host


def test_retry_keeps_terminal_history_and_only_checks_remaining_work():
    events = []
    flow, host = scenario(events)
    point = host.replays["old"].original
    stopped = c.execute(flow, OLD, POLICY, host, request_id="old", resume=True)
    assert stopped.continuation == ae.continue_work("resume", point, host.operations["op"], CURRENT, BASIS)
    assert stopped.decision.reason == "terminal" and not events
    result = c.execute(flow, NEXT, POLICY, host, request_id="new", retry_from="old")
    link = result.continuation
    assert link == ae.continue_work("retry", point, host.operations["op"], CURRENT, BASIS, target=NEXT)
    assert link.original.accepted.action == "finish" and link.completed == A
    assert link.decision.scope == B and RESULT in link.decision.progress.facts
    assert result.exploration.stop_reason(ISSUE, alternative=True) == "no_progress"
    assert result.operation.total.settled == result.operation.total.increments == {"requests": 1}
    assert events == [SECOND] and result.receipts == ("乙",)


def test_unknown_retry_retains_independently_verified_result():
    events = []
    flow, host = scenario(events, "unknown")
    host = replace(host, retained_feedback=ae.ExecutionFeedback(A | B, deliverable=A | B))
    result = c.execute(flow, NEXT, POLICY, host, request_id="new", retry_from="old")
    assert result.decision.action == "hold" and result.decision.scope == B
    assert not events and result.continuation.completed == A
    assert result.deliverable == A


def test_local_resume_only_runs_eligible_step_while_other_call_is_unknown():
    events = []
    flow, host = scenario(events, coverage=A | B)
    point, op = start("unknown")
    point = ae.ExecutionCheckpoint(ae.admit(OLD, POLICY), op.ledger(point.accepted))
    replay = replace(host.replays["old"], original=point, absent=frozenset({FIRST, SECOND}))
    host = replace(host, replays={"old": replay}, operations={"op": op},
                   eligibility=replace(CURRENT, scope=A))
    flow = replace(flow, prepare=lambda _: {"steps": (FIRST, SECOND)})
    result = c.execute(flow, OLD, POLICY, host, request_id="old", resume=True)
    assert events == [FIRST] and result.receipts == ("甲",)
    assert result.deliverable == A and result.decision.reason != "goal_met"
    assert [r.ref.scope for r in result.pending_calls] == [B]
    assert result.decision.reason == "unknown" and result.decision.scope == B


def test_local_resume_cannot_credit_another_object_from_graph_feedback():
    events = []
    flow, host = scenario(events, coverage=A | B)
    point, op = start()
    point = replace(point, exploration=None, accepted=ae.admit(OLD, POLICY), completed=B)
    replay = replace(host.replays["old"], original=point, absent=frozenset({FIRST, SECOND}))
    host = replace(host, replays={"old": replay}, operations={"op": op},
                   eligibility=replace(CURRENT, scope=A))
    flow = replace(flow, prepare=lambda _: {"steps": (FIRST,)})
    result = c.execute(flow, OLD, POLICY, host, request_id="old", resume=True)
    assert events == [FIRST] and result.receipts == ("甲",)
    assert result.deliverable == A and result.decision.reason != "goal_met"
    assert not result.blocked


INTENT = "独立复核"
TARGET = replace(NEW, basis="v2")
ADOPTED = ae.AdoptionReceipt("op", "task", "first", "乙", "v1", "v2", "written")


def independent(events, status, intent=INTENT, eligibility=FRESH, coverage=B):
    flow, host = scenario(events, status, coverage)
    replay = host.replays["old"]
    point = replace(replay.original, pending_effects=B)
    replay = replace(replay, original=point, adoptions={SECOND: ADOPTED}, absent=frozenset())
    new = replace(host.submissions["new"], operation_id="fresh", basis="v2",
                  key=ae.operation_key(TARGET, INTENT), steps=(FIRST, SECOND))
    basis = replace(BASIS, changed=B, revision="v2", receipt=ADOPTED)
    host = replace(host, submissions={**host.submissions, "new": new}, replays={"old": replay},
                   eligibility=eligibility, basis=basis, authorized_intents={"new": intent},
                   refresh=lambda step: c.Facts(replace(eligibility, scope=frozenset({step.object_ref})), BASIS))
    result = c.execute(flow, TARGET, POLICY, host, request_id="new", reanalyze_from="old")
    assert result.continuation == ae.continue_work(
        "reanalyze", point, host.operations["op"], eligibility, basis, target=TARGET, authorized_intent=intent)
    return result


def test_new_intent_rechecks_even_adopted_scope_and_never_inherits_missing_a():
    events = []
    result = independent(events, "saved")
    assert result.continuation.decision.scope == A | B and not result.continuation.completed
    assert result.adoptions == (ADOPTED,) and not result.operation.total.settled
    assert events == [FIRST, SECOND] and result.receipts == ("甲", "乙")
    assert not result.decision.outcome or not result.decision.outcome.goal_met
    assert not result.deliverable & A


@pytest.mark.parametrize("kind", ["retry", "reanalyze"])
def test_unresolved_original_call_blocks_even_new_carrier_or_new_intent(kind):
    events = []
    if kind == "reanalyze":
        result = independent(events, "unknown")
        assert result.adoptions == (ADOPTED,)
    else:
        flow, host = scenario(events, "unknown")
        result = c.execute(flow, NEXT, POLICY, host, request_id="new", retry_from="old")
        assert result.continuation == ae.continue_work(
            "retry", host.replays["old"].original, host.operations["op"], CURRENT, BASIS, target=NEXT)
    assert result.decision.action == "hold" and result.decision.scope == B
    assert result.operation.operation_id == "op" and not events and not result.receipts
    assert [r.status for r in result.pending_calls] == ["unknown"]


@pytest.mark.parametrize("intent,eligibility", [
    (None, FRESH), ("首轮", FRESH), (INTENT, replace(FRESH, scope=A)),
])
def test_new_request_still_requires_distinct_authorization_for_entire_target(intent, eligibility):
    events = []
    result = independent(events, "saved", intent, eligibility)
    assert result.decision.action == "reject"
    assert not events and not result.receipts and result.operation.operation_id == "op"


def test_resume_live_only_rechecks_b_against_current_claim():
    events = []
    flow, host = scenario(events)
    point, op = start()
    replay = replace(host.replays["old"], original=point)
    host = replace(host, replays={"old": replay}, operations={"op": op})
    result = c.execute(flow, OLD, POLICY, host, request_id="old", resume=True)
    assert result.continuation == ae.continue_work("resume", point, op, CURRENT, BASIS)
    assert result.continuation.decision.scope == B and events == [SECOND]
    assert result.receipts == ("乙",)


def test_new_analysis_can_finish_after_both_objects_are_verified_on_new_basis():
    events = []
    result = independent(events, "saved", coverage=A | B)
    assert events == [FIRST, SECOND]
    assert result.decision.reason == "goal_met"
    assert result.deliverable == A | B
