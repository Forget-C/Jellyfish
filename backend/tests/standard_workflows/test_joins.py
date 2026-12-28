"""混排稿只授权确定性核对，C 交回后不轮询，不发起新任务。"""

from dataclasses import replace
from typing import TypedDict

import pytest
from langgraph.graph import END, START, StateGraph
from langgraph.runtime import Runtime

from app import agent_execution as ae
from app.core.contracts.task import TaskStatus
from app.standard_workflows import assemble, carriers as c
from tests.standard_workflows.test_carriers import POLICY, host_for, material

B = c.Step("已有分场", "首段", "B")
C = c.Step("补分场", "尾段", "C", task_id="补稿-1")
D = c.Step("复核", "首段", "D")
TASK_STATE = {"ready": TaskStatus.succeeded, "failed": TaskStatus.failed,
              "waiting": TaskStatus.running, "missing": TaskStatus.queued, "empty": TaskStatus.succeeded}


@pytest.mark.parametrize("status", ["waiting", "failed"])
def test_independent_review_before_repair(status):
    received = []
    result = run(received, status)
    assert received == [B, D]
    assert result.receipts == ("B", "D")
    assert not result.decision.outcome.goal_met
    assert result.decision.outcome.pending == {"尾段"}
    assert result.tasks[0].status == TASK_STATE[status]


class Draft(TypedDict):
    scope: frozenset[str]
    existing: bool
    supplement: bool
    reviewed: bool


def run(received, status, *, joint=False, previous=None, mode="whole", skip=""):
    seed = material("首段", "op1")
    scope = seed.scope if mode == "specified" else frozenset({"首段", "尾段"})
    ctx = replace(seed, scope=scope, authorized_scope=scope)
    key = ae.operation_key(ctx, "首次")
    host = host_for(seed)
    steps = tuple(step for step in (B, C, D) if step.object_ref in scope)
    submission = replace(host.submissions["request1"], key=key, steps=steps)

    kept = ()
    operation = replace(host.operations["op1"], key=key)
    if previous:
        assert previous.submission == submission
        operation = previous.operation
        kept = previous.receipts

    def receive(step):
        received.append(step)
        return step.result_ref

    requirement = c.Requirement("补稿", waiting_for="作者-1" if status == "waiting" else "",
                                provider="修复补稿任务" if status == "failed" else "缺尾段原文", skip=skip)
    host = replace(host, submissions={"request1": submission},
                   operations={"op1": operation},
                   eligibility=replace(host.eligibility, scope=scope),
                   refresh=lambda step: c.Facts(replace(
                       host.eligibility, scope=frozenset({step.object_ref})), host.basis),
                   tasks={C.task_id: c.Task(key, ctx.basis, TASK_STATE[status],
                                           C.object_ref, C.result_ref, required=not skip)},
                   actions={step: c.Action("read", receive) for step in steps},
                   authorized=frozenset(steps),
                   requirements={} if status == "ready" or C not in steps else {C: (requirement,)})

    def existing(state, runtime: Runtime):
        return {"existing": "B" in kept or runtime.context.perform(B) == "B"}

    def supplement(state, runtime: Runtime):
        if status == "empty":
            dep, = runtime.context.assess(C)
            return {"supplement": dep.status == "unneeded"}
        return {"supplement": runtime.context.perform(C) == "C"}

    def review(state, runtime: Runtime):
        ready = state["existing"] and (not joint or state["supplement"])
        return {"reviewed": ready and ("D" in kept or runtime.context.perform(D) == "D")}

    def feedback(state):
        done = frozenset(ref for ref, ok in (("首段", state["reviewed"]), ("尾段", state.get("supplement", False))) if ok)
        deliverable = done if mode == "independent" or done == state["scope"] else frozenset()
        empty = frozenset({"尾段"}) if status == "empty" else frozenset()
        return ae.ExecutionFeedback(done, deliverable=deliverable, empty=empty)

    graph = StateGraph(Draft)
    graph.add_node("existing", existing)
    graph.add_node("supplement", supplement)
    graph.add_node("review", review)
    graph.add_edge(START, "existing")
    if C in steps:
        graph.add_edge(START, "supplement")
    graph.add_edge(["existing", "supplement"] if joint else "existing", "review")
    graph.add_edge("review", END)
    flow = assemble("script.check", ctx.goal, graph, prepare=lambda context: {"scope": context.scope},
                    feedback=feedback)
    result = c.execute(flow, ctx, replace(POLICY, allow_empty=True), host, request_id="request1")
    assert result.operation.total.settled == {"requests": 1}
    return result


@pytest.mark.parametrize("joint", [False, True])
@pytest.mark.parametrize("status", ["waiting", "failed"])
def test_only_outstanding_checks_after_answer(joint, status):
    received = []
    first = run(received, status, joint=joint)
    assert received == ([B] if joint else [B, D])
    assert first.decision.outcome.pending == ({"首段", "尾段"} if joint else {"尾段"})
    assert not first.decision.outcome.goal_met
    second = run(received, "ready", joint=joint, previous=first)
    assert second.receipts == (("C", "D") if joint else ("C",))
    assert received == ([B, C, D] if joint else [B, D, C])
    assert second.decision.outcome.goal_met


@pytest.mark.parametrize("mode,met,deliverable", [
    ("whole", False, set()), ("specified", True, {"首段"}), ("independent", False, {"首段"}),
])
def test_denominator(mode, met, deliverable):
    received = []
    result = run(received, "missing", mode=mode)
    assert received == [B, D]
    outcome = result.decision.outcome
    assert outcome.goal_met is met
    assert outcome.deliverable == deliverable
    assert outcome.pending == (set() if met else {"尾段"})
    assert bool(result.tasks) is (mode != "specified")


@pytest.mark.parametrize("basis", ["", "稿件清单确认尾段无需补分场"])
def test_empty_supplement_requires_basis(basis):
    received = []
    result = run(received, "empty", skip=basis)
    assert received == [B, D]
    assert result.decision.outcome.goal_met is bool(basis)
    dep, = result.dependencies
    assert dep.status == ("unneeded" if basis else "missing")


@pytest.mark.parametrize("status,kind,reason", [
    ("waiting", "waiting", "作者-1"),
    ("missing", "missing", "缺尾段原文"),
    ("failed", "missing", "修复补稿任务"),
])
def test_handoff_distinguishes_blockers(status, kind, reason):
    received = []
    result = run(received, status)
    assert received == [B, D]
    dep, = result.dependencies
    assert (dep.consumer, dep.status, dep.reason) == (C, kind, reason)
    assert dep.consumer.task_id == "补稿-1"
    assert result.tasks == (c.Task(result.submission.key, "v1", TASK_STATE[status], "尾段", "C"),)
    assert not result.blocked
