"""G-01/02 图位置不作生效证明，接收端只允许补办已核实未执行的动作。"""

from dataclasses import replace

import pytest
from langgraph.graph import END, START, StateGraph
from langgraph.runtime import Runtime

from app import agent_execution as ae
from app.core.contracts.task import TaskStatus
from app.standard_workflows import assemble, carriers as c
from tests.standard_workflows.test_carriers import POLICY, host_for, material


CTX = material("甲", "op1")
B = c.Step("采用", "甲", "v2")
C = c.Step("下游", "甲", "核验", "task-c")
SAVED = ae.AdoptionReceipt("op1", "turn", "turn1", "甲", "v1", "v2", "saved-b")


def replay(events, *, initial=False, repeat=1, lookup=False, skip=False, changes=None, approved=True, adopted=True, steps=(B, C), **facts):
    host = host_for(CTX)
    scope = frozenset(step.object_ref for step in steps)
    ctx = replace(CTX, scope=scope, authorized_scope=scope)
    key = ae.operation_key(ctx, "首次")
    host = replace(host, eligibility=replace(host.eligibility, scope=scope),
                   operations={"op1": replace(host.operations["op1"], key=key)})
    submission = replace(host.submissions["request1"], steps=steps, key=key)
    accepted = ae.admit(ctx, POLICY)
    point = ae.ExecutionCheckpoint(accepted, host.operations["op1"].ledger(accepted))
    task = c.Task(submission.key, "v1", TaskStatus.queued, "甲", "核验")
    history = c.Replay(submission, point, {B: SAVED} if adopted else {}, **facts)

    def receive(step):
        events.append(step)
        return "new"

    def advance(state, runtime: Runtime):
        events.append(state["position"])
        for step in (() if skip else steps * repeat):
            events.append(runtime.context.perform(step))
        return state

    graph = StateGraph(dict)
    graph.add_node("advance", advance)
    graph.add_edge(START, "advance")
    graph.add_edge("advance", END)
    flow = assemble("script.check", CTX.goal, graph,
                    prepare=lambda _: {"position": "B" if adopted else "done"},
                    feedback=lambda _: ae.ExecutionFeedback(ctx.scope))
    host = replace(host, submissions={"request1": submission}, tasks={"task-c": task},
                   actions={s: c.Action("start_task" if s.task_id else "write", receive) for s in steps},
                   authorized=frozenset(steps), refresh=lambda step: c.Facts(
                       replace(host.eligibility, edit=True, approved=approved, scope=frozenset({step.object_ref})),
                       host.basis),
                   replays={} if initial else {"request1": history})
    return c.execute(flow, replace(ctx, **(changes or {})), POLICY, host, request_id="request1",
                     resume=not initial and not lookup)


def test_initial_repeat_reuses_write_and_existing_task():
    events = []
    result = replay(events, initial=True, repeat=2, adopted=False)
    assert events == ["done", B, "new", "task-c", "new", "task-c"]
    assert result.receipts == ("new",)


def test_redelivery_only_returns_original_receipts():
    events = []
    result = replay(events, lookup=True)
    assert result.decision.action == "lookup"
    assert result.submission.execution_id == "run-甲"
    assert result.adoptions == (SAVED,)
    assert result.tasks[0].status == TaskStatus.queued
    assert not events and not result.receipts
    for changes in ({"goal": "其它"}, {"basis": "v3"}):
        rejected = replay(events, lookup=True, changes=changes)
        assert rejected.decision.action == "reject" and not rejected.adoptions
    assert not events


def test_lagging_graph_links_both_receipts_without_new_work():
    events = []
    result = replay(events)
    assert events == ["B", "saved-b", "task-c"]
    assert result.adoptions == (SAVED,) and result.tasks[0].status == TaskStatus.queued
    assert not result.receipts and result.operation.total.settled == {"requests": 1}
    assert not result.decision.outcome or not result.decision.outcome.goal_met


@pytest.mark.parametrize("approved, absent, expected", [
    (True, False, "verify_effect"), (False, True, "approval_denied"), (True, True, "new"),
])
def test_ahead_requires_proven_absence_and_current_approval(approved, absent, expected):
    events = []
    result = replay(events, steps=(B,), adopted=False, approved=approved,
                    absent=frozenset({B}) if absent else frozenset())
    if expected == "new":
        assert events == ["done", B, "new"] and result.receipts == ("new",)
    else:
        assert events == ["done", None] and not result.receipts
        assert result.decision.reason == expected and not result.decision.outcome


def test_unrecoverable_position_stops_only_affected_object():
    events = []
    other = c.Step("采用", "乙", "v4")
    result = replay(events, steps=(other, B), lost=frozenset({other}))
    assert events == ["B", None, "saved-b"]
    assert result.adoptions == (SAVED,) and not result.receipts
    assert result.decision.action == "stop" and result.decision.reason == "position_lost"
    assert result.decision.scope == {"乙"} and not result.decision.outcome
    assert result.operation.total.settled == {"requests": 1}


def test_finished_graph_cannot_skip_missing_effect():
    events = []
    result = replay(events, steps=(B,), adopted=False, skip=True)
    assert events == ["done"]
    assert result.decision.reason == "verify_effect" and not result.decision.outcome


@pytest.mark.parametrize("initial", [True, False])
def test_accepted_task_blocks_goal_even_with_full_feedback(initial):
    result = replay([], initial=initial, steps=(C,))
    assert result.tasks[0].status == TaskStatus.queued
    assert not result.decision.outcome or not result.decision.outcome.goal_met
