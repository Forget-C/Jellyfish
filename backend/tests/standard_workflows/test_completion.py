"""合成分段已生成。只可核对既有事实，不允许重做、外发或自行保存。"""

from dataclasses import replace

import pytest
from langgraph.graph import END, START, StateGraph

from app import agent_execution as ae
from app.core.contracts.task import TaskStatus
from app.standard_workflows import assemble, carriers as c
from app.standard_workflows.completion import Review, conclude
from tests.standard_workflows.test_carriers import POLICY, host_for, material

A = c.Source("甲", "作者", "稿2", "v1", "正文")


def run(events, *, whole=False, extra=None, policy=POLICY, **options):
    ctx = material("甲", "op1")
    host = host_for(ctx)
    if whole:
        scope = frozenset({"甲", "乙"})
        ctx = replace(ctx, scope=scope, authorized_scope=scope)
        key = ae.operation_key(ctx, "首次")
        host = replace(host, eligibility=replace(host.eligibility, scope=scope),
                       operations={"op1": replace(host.operations["op1"], key=key)},
                       submissions={"request1": replace(host.submissions["request1"], key=key)})
    step = c.Step("起草", "甲", "稿2", task_id="写稿")
    sub = replace(host.submissions["request1"], steps=(step,))
    task = c.Task(sub.key, ctx.basis, TaskStatus.succeeded, "甲", "稿2")
    host = replace(host, submissions={"request1": sub}, tasks={"写稿": task})

    def finished(state):
        events.append("专业返回")
        return {"draft": A}

    def collect(state):
        events.append(("步骤完成", state["draft"].revision))
        return state

    def feedback(state):
        events.append("图结束")
        reviews = tuple(Review(*pair) for pair in options.pop("reviews", ()))
        result = conclude(ctx, {"甲": state["draft"], **(extra or {})}, policy=policy,
                          independent={"甲"}, reviews=reviews, **options)
        return replace(result, agent_ended=True)

    graph = StateGraph(dict)
    graph.add_node("draft", finished)
    graph.add_edge(START, "draft")
    graph.add_node("collect", collect)
    graph.add_edge("draft", "collect")
    graph.add_edge("collect", END)
    flow = assemble("script.check", ctx.goal, graph, prepare=lambda _: {"start": True}, feedback=feedback)
    result = c.execute(flow, ctx, policy, host, request_id="request1")
    assert result.tasks == (task,)
    assert result.operation.total.settled == {"requests": 1}
    assert result.receipts == ()
    assert events == ["专业返回", ("步骤完成", "稿2"), "图结束"]
    return result


@pytest.mark.parametrize("reviews", [(), ((A, "作者"),), ((replace(A, revision="稿1"), "审稿人"),)])
def test_terminal_without_independent_check(reviews):
    outcome = run([], reviews=reviews).decision.outcome
    assert outcome.feedback.agent_ended
    assert not outcome.goal_met and not outcome.adopted and not outcome.deliverable
    assert outcome.pending == {"甲"}
    assert outcome.feedback.gaps[0].reason == "independent_review"


def test_candidate_and_formal_endpoints():
    reviews = ((A, "审稿人"),)
    candidate = run([], reviews=reviews)
    assert candidate.next_actor is None
    assert candidate.decision.outcome.goal_met and not candidate.decision.outcome.adopted
    receipt = ae.AdoptionReceipt("op1", "turn", "turn1", "甲", "v1", "稿2", "存1")
    formal = {"reviews": reviews, "formal": True}
    for receipts in ((), (replace(receipt, after="稿1"),), (replace(receipt, carrier_id="other"),)):
        pending = run([], receipts=receipts, **formal).decision.outcome
        assert pending.verified == {"甲"} and not pending.adopted and not pending.goal_met
        assert pending.feedback.gaps[0].reason == "adoption_required"
    saved = run([], receipts=(receipt,), **formal).decision.outcome
    assert saved.goal_met and saved.adopted == {"甲"}


def test_original_scope_empty_partial_and_complete():
    checked = {"reviews": ((A, "审稿人"),), "whole": True}
    b = replace(A, object_ref="乙")
    empty = {"乙": "本次无新增场次"}
    allowed = replace(POLICY, allow_empty=True)
    for options in ({}, {"empty": empty}, {"extra": {"乙": A}},
                    {"extra": {"乙": replace(b, basis="旧稿")}}):
        partial = run([], **checked, **options).decision.outcome
        assert partial.deliverable == {"甲"} and partial.pending == {"乙"}
        gap, = partial.feedback.gaps
        assert gap.scope == "乙" and gap.limitation and not gap.next_step
    unchanged = run([], **checked, empty=empty, policy=allowed).decision.outcome
    assert unchanged.goal_met and unchanged.feedback.empty == {"乙"}
    assert unchanged.deliverable == {"甲"}
    full = run([], **checked, extra={"乙": b, "丙": replace(b, object_ref="丙")})
    assert full.next_actor is None and full.decision.outcome.deliverable == {"甲", "乙"}
    assert full.decision.outcome.goal_met


def test_only_authorized_outstanding_work_is_suggested():
    pending = {("甲", "independent_review"): "复核甲", ("乙", "missing_content"): "补乙",
               ("甲", "adoption_required"): "保存甲", ("丙", "missing_content"): "补丙"}
    result = run([], remaining=pending)
    assert [gap.next_step for gap in result.decision.outcome.feedback.gaps] == ["复核甲"]
    partial = run([], whole=True, reviews=((A, "审稿人"),), remaining=pending)
    assert [gap.next_step for gap in partial.decision.outcome.feedback.gaps] == ["补乙"]
    done = run([], reviews=((A, "审稿人"),), remaining=pending)
    assert done.next_actor is None and done.decision.outcome.feedback.gaps == ()
