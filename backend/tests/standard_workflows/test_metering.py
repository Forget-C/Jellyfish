"""F-01、B-02。合成调用仅接收预占成功的申请，重复 saved 不增加费用。"""

from dataclasses import replace

import pytest
from langgraph.graph import END, START, StateGraph
from langgraph.runtime import Runtime

from app import agent_execution as ae
from app.standard_workflows import assemble, carriers, groups
from tests.standard_workflows.test_carriers import POLICY, host_for, material


def goal(ctx, received, *, delegated=False, used=1, changes=None):
    host = host_for(ctx, used=used)
    step = host.submissions["request1"].steps[1]
    ref = ae.CallRef(ctx.operation_id + "-check", ctx.claim_id or ctx.carrier_id, "model", ctx.scope)

    def receive(call):
        received.append(call)
        return ("saved", "saved")

    def check(state, runtime: Runtime):
        return {"receipt": runtime.context.perform(step)}

    graph = StateGraph(dict)
    graph.add_node("check", check)
    graph.add_edge(START, "check")
    graph.add_edge("check", END)
    flow = assemble("script.check", ctx.goal, graph, prepare=lambda _: {},
                    feedback=lambda _: ae.ExecutionFeedback(ctx.scope))
    action = carriers.Metered(ae.WorkRequest(ref), ae.ExecutionFeedback(frozenset()), receive)
    if delegated:
        main = ae.Assignment.main(ae.admit(ctx, POLICY), "作者", frozenset())
        action = replace(action, assignment=main.delegate("编辑", limits={"requests": 1}))
    facts = carriers.Facts(replace(host.eligibility, **(changes or {})),
                           replace(host.basis, model=ae.ModelCheck("m", "m", True)))
    host = replace(host, actions={step: action}, authorized=frozenset({step}), refresh=lambda _: facts)
    return groups.Goal(flow, ctx, POLICY, host, "稿件")


def run(*goals):
    return [result for batch in groups.group_request("request1", goals) for result in batch.execute()]


def test_ordinary_receipts_only_settle_once():
    received = []
    result, = run(goal(material("甲", "op1"), received))
    assert received == [ae.CallRef("op1-check", "turn1", "model", frozenset({"甲"}))]
    assert result.decision.reason == "received"
    assert result.receipts == ("saved", "duplicate")
    assert result.operation.total.settled == {"requests": 2}
    assert result.operation.carriers["turn", "turn1"].budget.layers["task"].settled == {"requests": 1}
    assert not result.operation.assignments


def test_delegated_receipts_use_original_assignment_once():
    received = []
    result, = run(goal(material("乙", "op2"), received, delegated=True))
    assert len(received) == 1
    assert result.receipts == ("saved", "duplicate")
    assert result.operation.total.settled == {"requests": 2}
    assert result.operation.assignments["op2-check"].path == ("作者", "编辑")
    assert result.operation.quotas[("turn", "turn1"), ("作者", "编辑")].settled == {"requests": 1}


def test_metered_diagnosis_limits_actual_delivery():
    item = goal(material("甲", "op1"), [])
    step, = item.host.authorized
    issue = ae.Problem(item.context.goal, "甲", "正文", "保真", "v1")
    query = ae.Query(issue, (ae.Finding(issue, "diagnosis"),))
    action = replace(item.host.actions[step], review=lambda _: query)
    feedback = ae.ExecutionFeedback(item.context.scope, deliverable=item.context.scope)
    result, = run(replace(item, flow=replace(item.flow, feedback=lambda _: feedback),
                          host=replace(item.host, actions={step: action})))
    assert result.decision.reason == "unresolved"
    assert not result.decision.outcome.deliverable and not result.deliverable


def test_delegated_joint_work_checks_limit_before_first_request():
    received = []
    item = goal(material("甲", "op1"), received, delegated=True, used=0)
    step, = item.host.authorized
    facts = replace(item.host.refresh(step), joint_required={"requests": 2})
    result, = run(replace(item, host=replace(item.host, refresh=lambda _: facts)))
    assert not received and not result.receipts
    assert result.decision.reason == "exhausted"
    assert result.decision.capacity.checks["delegation:2", "requests"].gap == 1


@pytest.mark.parametrize("split", [False, True])
def test_grouped_or_split_then_switch_to_task(split):
    received = []
    first = goal(material("甲", "op1"), received, used=2)
    second = goal(material("乙", "op2"), received, delegated=True, used=0)
    if split:
        second = replace(second, separate="独立交付")
    batches = groups.group_request("request1", (first, second))
    assert len(batches) == (2 if split else 1)
    a, b = [result for batch in batches for result in batch.execute()]
    assert [item.call_id for item in received] == ["op1-check", "op2-check"]
    for result, spent, remaining in [(a, 3, 0), (b, 1, 2)]:
        total = result.operation.total
        assert total.settled == {"requests": spent}
        assert not any(total.reserved.values())
        assert total.limits["requests"] - spent == remaining
    for original, prior in [(first, a), (second, b)]:
        task = replace(original.context, carrier="task", carrier_id="job", claim_id="claim1")
        follow = goal(task, received)
        step, = follow.host.authorized
        action = follow.host.actions[step]
        new_ref = replace(action.work.ref, call_id=task.operation_id + "-next")
        host = replace(follow.host, operations={task.operation_id: prior.operation},
                       actions={step: replace(action, work=ae.WorkRequest(new_ref))})
        result, = run(replace(follow, host=host))
        if prior is a:
            assert result.decision.reason == "exhausted"
        else:
            assert result.operation.total.settled == {"requests": 2}
            assert result.operation.owners["op2-next"] == ("task", "job")
    assert [item.call_id for item in received[2:]] == ["op2-next"]


@pytest.mark.parametrize("delegated", [False, True])
@pytest.mark.parametrize("changes, reason", [
    ({"access": False}, "access_denied"),
    ({"stopped_turn": "turn1"}, "reply_stopped"),
])
def test_change_of_assignment_does_not_override_stop(delegated, changes, reason):
    received = []
    item = goal(material("甲", "op1"), received, changes=changes, delegated=delegated)
    result, = run(item)
    assert result.decision.reason == reason
    assert not received and not result.receipts and result.operation is None


def test_program_only_rebuild_route_reuse_and_merge():
    ctx = material("甲", "op1")
    host = host_for(ctx)
    step = host.submissions["request1"].steps[0]
    program = []

    def rebuild(_):
        program.append("重建位置")
        return {"position": step.name}

    def route(state):
        program.append("条件选择")
        return "reuse" if state["position"] == "读取" else END

    def reuse(state, runtime: Runtime):
        return {"ref": runtime.context.perform(step)}

    def merge(state):
        program.append(("合并", state["ref"]))
        return state

    graph = StateGraph(dict)
    graph.add_conditional_edges(START, route)
    graph.add_node("reuse", reuse)
    graph.add_node("merge", merge)
    graph.add_edge("reuse", "merge")
    graph.add_edge("merge", END)
    flow = assemble("script.check", ctx.goal, graph, prepare=rebuild,
                    feedback=lambda _: ae.ExecutionFeedback(ctx.scope))
    host = replace(host, actions={step: carriers.Action("read", lambda s: s.result_ref)},
                   authorized=frozenset({step}), refresh=lambda _: carriers.Facts(host.eligibility, host.basis))
    result = carriers.execute(flow, ctx, POLICY, host, request_id="request1")
    assert program == ["重建位置", "条件选择", ("合并", "甲-正文")]
    assert result.receipts == ("甲-正文",)
    assert result.operation == host.operations["op1"]


def test_delegation_quota_denial_does_not_commit_trial_reservation():
    received = []
    item = goal(material("甲", "op1"), received, delegated=True)
    step, = item.host.authorized
    action = item.host.actions[step]
    main = ae.Assignment.main(ae.admit(item.context, POLICY), "作者", frozenset())
    denied = replace(action, assignment=main.delegate("编辑", limits={"requests": 0}))
    result, = run(replace(item, host=replace(item.host, actions={step: denied})))
    assert result.decision.reason == "exhausted"
    assert not received and not result.receipts and result.operation is None
