"""v1 仅核对首段 B、补尾段 C、核首段覆盖 D。A 验范围。三项齐全才结束，禁写原稿。"""

from dataclasses import replace
from threading import Event
from typing import TypedDict

import pytest
from langgraph.graph import END, START, StateGraph
from langgraph.runtime import Runtime

from app import agent_execution as ae
from app.standard_workflows import assemble, carriers as c
from tests.standard_workflows.test_carriers import POLICY, host_for, material

B = c.Step("已有分场", "首段", "B")
C = c.Step("补分场", "尾段", "C")
D = c.Step("核覆盖", "首段覆盖", "D")
STEPS = (B, C, D)
ALL = frozenset({"首段", "尾段", "首段覆盖"})


@pytest.mark.parametrize("order", [(B, C), (C, B)])
def test_full_script(order):
    received = []
    result = run(received, order=order)
    assert received == [*order, D]
    assert result.receipts == tuple(s.result_ref for s in (*order, D))
    assert result.decision.outcome.goal_met
    assert result.deliverable == ALL
    assert {fact.problem.object_ref for fact in result.decision.progress.facts} == ALL


class Draft(TypedDict):
    scope: frozenset[str]
    existing: tuple
    supplement: tuple
    reviewed: bool


def run(received, *, order=(B, C), status="ready", joint=False, answer=None, overlap=False, used=None,
        revise=None, retained=None):
    seed = material("首段", "op1")
    ctx = replace(seed, scope=ALL, authorized_scope=ALL)
    key = ae.operation_key(ctx, "首次")
    host = host_for(seed, used=used or 1)
    submission = replace(host.submissions["request1"], key=key, steps=STEPS)
    operation = replace(host.operations["op1"], key=key)
    first = Event()

    def receive(step):
        received.append(step)
        return step.result_ref

    host = replace(host, submissions={"request1": submission}, operations={"op1": operation},
                   eligibility=replace(host.eligibility, scope=ALL),
                   refresh=lambda s: c.Facts(replace(host.eligibility, scope=frozenset({s.object_ref})),
                                             host.basis),
                   actions={s: c.Action("read", receive) for s in STEPS}, authorized=frozenset(STEPS))

    if used:
        def submit(call):
            assert call.scope == {"尾段"}
            receive(C)
            return ("saved",)

        ref = ae.CallRef("补分场", "turn1", "model", frozenset({"尾段"}))
        action = c.Metered(ae.WorkRequest(ref), ae.ExecutionFeedback(frozenset()), submit)
        host = replace(host, actions={**host.actions, C: action},
                       basis=replace(host.basis, model=ae.ModelCheck("m", "m", True)))
    if status == "waiting":
        gap = c.Gap("场界未定", "尾段-1", "尾段", "作者", ("拆", "合"), release="正式确认")
        host = replace(host, gaps={"场界": gap}, requirements={C: (c.Requirement("补稿", decision="场界"),)})
        if answer is not None:
            formal = dict(kind="decision", key="场界", basis="v1", evidence="尾段-1", choice="拆", effective=True)
            host = replace(host, answers={"场界": c.Answer(**(formal | answer))})
    if status == "failed" and answer is None:
        host = replace(host, requirements={C: (c.Requirement("补稿", provider="修复失败段"),)})
    if answer is not None or revise:
        saved = {s: ae.AdoptionReceipt("op1", "turn", "turn1", s.object_ref, "v1", s.result_ref,
                                       s.result_ref) for s in received}
    if answer is not None:
        accepted = ae.admit(ctx, POLICY)
        point = ae.ExecutionCheckpoint(accepted, operation.ledger(accepted))
        history = c.Replay(submission, point, saved, absent=frozenset(STEPS) - saved.keys())
        host = replace(host, replays={"request1": history})

    def authorize(state):
        assert state["scope"] == ALL
        return {"scope": ALL}

    def branch(step, field):
        def collect(state, runtime: Runtime):
            if step == order[1]:
                assert first.wait(5)
            reply = runtime.context.perform(step)
            if step == C and used and reply == "saved":
                reply = "C"
            first.set()
            return {field: (reply, reply) if reply else ()}
        return collect

    def review(state, runtime: Runtime):
        ready = set(state["existing"]) == {"B"}
        ready = ready and (not joint or set(state["supplement"]) == {"C"})
        return {"reviewed": ready and bool(runtime.context.perform(D))}

    def feedback(state):
        done = set()
        if set(state["existing"]) == {"B"}:
            done.add("首段")
        if set(state["supplement"]) == {"C"}:
            done.add("尾段")
        if state["reviewed"]:
            done.add("首段覆盖")
        # D 核的是固定原文，场界候选冲突不影响这份证明。
        edits = {"B": ("首行", "保留"), "C": ("首行" if overlap else "末行", "拆分")}
        targets = {}
        for reply in state["existing"] + state["supplement"]:
            line, choice = edits[reply]
            targets.setdefault(line, {})[reply] = choice
        gaps = []
        for line, choices in targets.items():
            if len(set(choices.values())) > 1:
                for step in (B, C):
                    done.remove(step.object_ref)
                    gaps.append(ae.GoalGap(step.object_ref, line + "场界冲突", "v1", "请作者选择保留或拆分"))
        findings = []
        for obj in done:
            deps = frozenset({"首段"}) if obj == "首段覆盖" else frozenset()
            problem = ae.Problem(ctx.goal, obj, "场界", "完整", "v1", dependencies=deps)
            findings.extend((ae.Finding(problem, "verified_result", obj + "证明"), ae.Finding(problem, "resolved")))
        return ae.ExecutionFeedback(frozenset(done), deliverable=frozenset(done), gaps=tuple(gaps),
                                    findings=tuple(findings))

    graph = StateGraph(Draft)
    graph.add_node("authorize", authorize)
    graph.add_node("existing_work", branch(B, "existing"))
    graph.add_node("supply", branch(C, "supplement"))
    graph.add_node("review", review)
    graph.add_edge(START, "authorize")
    graph.add_edge("authorize", "existing_work")
    graph.add_edge("authorize", "supply")
    graph.add_edge(["existing_work", "supply"] if joint else "existing_work", "review")
    graph.add_edge("review", END)
    flow = assemble("script.check", ctx.goal, graph, prepare=lambda context: {"scope": context.scope},
                    feedback=feedback)
    if revise:
        point = ae.ExecutionCheckpoint(revise.decision, revise.operation.ledger(revise.decision))
        replay = c.Replay(revise.submission, point, saved)
        new = replace(submission, execution_id="second", basis="v2", steps=(B, D))
        host = replace(host, submissions={"request1": submission, "new": new},
                       retained_feedback=retained or revise.decision.outcome.feedback,
                       operations={"op1": revise.operation}, replays={"request1": replay},
                       basis=replace(host.basis, changed=frozenset({"首段"}), revision="v2"))
        return c.execute(flow, replace(ctx, basis="v2", carrier_id="turn2"), POLICY, host,
                         request_id="new", revise_from="request1")
    result = c.execute(flow, ctx, POLICY, host, request_id="request1", resume=answer is not None)
    if used != 3:
        assert result.operation.total.settled == {"requests": 2 if used else 1}
    return result


def test_old_completion_cannot_override_current_recheck():
    previous = run([])
    revised = run([], revise=previous, retained=ae.ExecutionFeedback(frozenset()))
    assert previous.deliverable and not revised.deliverable


@pytest.mark.parametrize("joint", [False, True])
@pytest.mark.parametrize("status", ["waiting", "failed"])
def test_partial_then_finish(status, joint):
    received = []
    prior = run(received, status=status, joint=joint)
    expected = [B] if joint else [B, D]
    assert received == expected
    assert prior.receipts == tuple(s.result_ref for s in expected)
    assert prior.deliverable == ({"首段"} if joint else {"首段", "首段覆盖"})
    assert prior.decision.outcome.pending == ALL - prior.deliverable
    assert not prior.decision.outcome.goal_met
    if status == "waiting":
        assert prior.todos[0].consumers == {C}
        for change in (dict(kind="edit"), dict(basis="v0")):
            still = run(received, status=status, joint=joint, answer=change)
            assert still.todos == prior.todos and not still.receipts
            assert still.deliverable == prior.deliverable and not still.decision.outcome.goal_met
            assert received == expected
    final = run(received, status=status, joint=joint, answer={})
    assert received == expected + ([C, D] if joint else [C])
    assert final.receipts == (("C", "D") if joint else ("C",))
    assert final.decision.outcome.goal_met and final.deliverable == ALL


@pytest.mark.parametrize("order", [(B, C), (C, B)])
def test_overlap_keeps_independent_coverage(order):
    received = []
    result = run(received, order=order, overlap=True)
    assert received == [*order, D]
    assert result.receipts == tuple(s.result_ref for s in (*order, D))
    assert result.deliverable == {"首段覆盖"}
    assert result.decision.outcome.pending == {"首段", "尾段"}
    assert not result.decision.outcome.goal_met
    assert {g.scope for g in result.decision.outcome.feedback.gaps} == {"首段", "尾段"}


@pytest.mark.parametrize("used", [1, 3])
def test_supplement_limit(used):
    received = []
    result = run(received, used=used)
    if used == 3:
        assert received == [B, D]
        assert result.decision.reason == "exhausted" and result.decision.scope == {"尾段"}
        assert result.operation is None
        assert result.receipts == ("B", "D")
        assert result.deliverable == {"首段", "首段覆盖"}
    else:
        assert received == [B, C, D]
        assert result.receipts == ("B", "saved", "D")


def test_revised_first_paragraph():
    received = []
    original = run(received)
    changed = run(received, revise=original)
    assert received == [B, C, D] and not changed.receipts
    assert {a.receipt_id for a in changed.adoptions} == {"B", "C", "D"}
    assert changed.decision.reason == "basis_changed"
    assert changed.decision.scope == {"首段", "首段覆盖"}
    assert changed.deliverable == {"尾段"}
    assert changed.continuation.completed == {"尾段"}
    assert changed.continuation.original.accepted == original.decision
    assert original.decision.outcome.goal_met and original.deliverable == ALL
