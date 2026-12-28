"""D-06、G-06。只允许核对甲乙丙丁。甲乙共用决定，丙独立，丁等待另一决定。"""

from dataclasses import replace

import pytest
from langgraph.graph import END, START, StateGraph
from langgraph.runtime import Runtime

from app import agent_execution as ae
from app.standard_workflows import assemble, carriers as c
from tests.standard_workflows.test_carriers import POLICY, host_for, material


A, B, C, D = STEPS = tuple(c.Step("核对", ref, ref + "-证明") for ref in "甲乙丙丁")
GAP = c.Gap("上游未确定季节", "大纲-2", "甲", "作者", ("冬", "夏"), release="作者正式选定季节")


def run(received, *, answer=None, gap=GAP):
    seed = material("甲", "op1")
    scope = frozenset("甲乙丙丁")
    ctx = replace(seed, scope=scope, authorized_scope=scope)
    key = ae.operation_key(ctx, "首次")
    host = host_for(seed)
    submission = replace(host.submissions["request1"], steps=STEPS, key=key)

    def receive(step):
        received.append(step)
        return step.result_ref

    def check(state, runtime: Runtime):
        return {"done": frozenset(s.object_ref for s in STEPS if runtime.context.perform(s))}

    graph = StateGraph(dict)
    graph.add_node("check", check)
    graph.add_edge(START, "check")
    graph.add_edge("check", END)
    flow = assemble("script.check", ctx.goal, graph, prepare=lambda _: {},
                    feedback=lambda state: ae.ExecutionFeedback(state["done"], deliverable=state["done"]))
    host = replace(host, submissions={"request1": submission},
                   operations={"op1": replace(host.operations["op1"], key=key)},
                   eligibility=replace(host.eligibility, scope=scope),
                   refresh=lambda step: c.Facts(replace(host.eligibility, scope=frozenset({step.object_ref})),
                                                host.basis),
                   actions={s: c.Action("read", receive) for s in STEPS}, authorized=frozenset(STEPS),
                   gaps={"季节": gap, "天气": replace(GAP, reason="天气未定", object_ref="丁", options=("晴", "雨"),
                                                    release="作者正式选定天气")},
                   requirements={s: (c.Requirement("确认", decision=k),)
                                 for s, k in ((A, "季节"), (B, "季节"), (D, "天气"))})
    if answer:
        accepted = ae.admit(ctx, POLICY)
        point = ae.ExecutionCheckpoint(accepted, host.operations["op1"].ledger(accepted))
        saved = {s: ae.AdoptionReceipt("op1", "turn", "turn1", s.object_ref, "v1", s.result_ref,
                                       "saved-" + s.result_ref) for s in received}
        history = c.Replay(submission, point, saved, absent=frozenset(STEPS) - saved.keys())
        host = replace(host, answers={"季节": c.Answer(**answer)}, replays={"request1": history})
    result = c.execute(flow, ctx, POLICY, host, request_id="request1", resume=bool(answer))
    assert result.operation.total.settled == {"requests": 1}
    return result


def test_shared_question():
    received = []
    result = run(received)
    assert received == [C] and result.receipts == ("丙-证明",)
    assert result.decision.outcome.pending == {"甲", "乙", "丁"}
    season, weather = result.todos
    assert (season.key, season.gap, season.consumers) == ("季节", GAP, {A, B})
    assert season.gap.release == "作者正式选定季节"
    assert weather.consumers == {D}
    assert result.next_actor == "作者"


FORMAL = dict(kind="decision", key="季节", basis="v1", evidence="大纲-2", choice="冬", effective=True)


@pytest.mark.parametrize("change", [
    dict(kind="edit"), dict(kind="status"), dict(kind="notification"), dict(basis="old"),
    dict(evidence="大纲-1"), dict(effective=False), dict(key="天气"), dict(choice="春"),
])
def test_unconfirmed(change):
    received = []
    first = run(received)
    for _ in range(2):
        result = run(received, answer=FORMAL | change)
        assert result.todos == first.todos and not result.receipts
        assert received == [C]


def test_effective_once():
    received = []
    run(received)
    result = run(received, answer=FORMAL)
    assert result.receipts == ("甲-证明", "乙-证明")
    assert result.decision.outcome.pending == {"丁"}
    again = run(received, answer=FORMAL)
    assert not again.receipts and len(again.adoptions) == 3
    assert received == [C, A, B]
    assert [todo.key for todo in again.todos] == ["天气"]


@pytest.mark.parametrize("changes,reason", [
    (dict(prerequisite="季节"), "wait_cycle"),
    (dict(prerequisite="未知"), "unreachable"),
    (dict(release=""), "unreachable"),
    (dict(stopped=True), "followup_stopped"),
])
def test_stop_locally(changes, reason):
    received = []
    first = run(received)
    result = run(received, answer=FORMAL if "stopped" in changes else FORMAL | {"effective": False},
                 gap=replace(GAP, **changes))
    assert result.todos == first.todos[1:]
    stopped = [(d.consumer, d.reason) for d in result.dependencies if d.status == "stopped"]
    assert stopped == [(A, reason), (B, reason)]
    assert received == [C] and not result.receipts
    assert result.decision.outcome.deliverable == {"丙"}
    assert not result.decision.outcome.goal_met
