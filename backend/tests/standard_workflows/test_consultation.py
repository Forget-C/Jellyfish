"""E6 确定性调用保护。仅授权甲的衔接咨询，正式任务另行受理。"""

from dataclasses import replace

import pytest
from langgraph.graph import END, START, StateGraph
from langgraph.runtime import Runtime

from app import agent_execution as ae
from app.standard_workflows import assemble, carriers, consultation
from tests.standard_workflows.test_carriers import host_for, material


START_JOB = carriers.Step("正式受理", "甲", "意见1")
ASK = carriers.Step("咨询", "甲", "意见1")
REQUEST = consultation.Request(frozenset({"甲"}), frozenset({"查词"}),
                               frozenset({"read"}), {"requests": 1})
ANSWER = consultation.Advice(evidence=("句1",), suggestion="补充过渡", candidate="次日",
                             gaps=("时间待定",))


def run(received, request=REQUEST, answer=ANSWER, *, convert=False, approved=False):
    ctx = replace(material("甲", "op1"), supports_tools=True)
    host = host_for(ctx)
    submission = replace(host.submissions["request1"], steps=(ASK, START_JOB))

    def review(brief):
        received.append(brief)
        return answer

    def ask(state, runtime: Runtime):
        return {"answer": runtime.context.perform(ASK, request=request)}

    def formal(state, runtime: Runtime):
        if convert and state.get("answer") == ANSWER:
            runtime.context.perform(START_JOB)
        return state

    def accept(step):
        received.append(step)
        return "已受理-job1"

    def refresh(step):
        eligibility = host.eligibility
        if step == START_JOB:
            eligibility = replace(eligibility, approved=approved)
        return carriers.Facts(eligibility, host.basis)

    graph = StateGraph(dict)
    graph.add_node("ask", ask)
    graph.add_edge(START, "ask")
    graph.add_node("formal", formal)
    graph.add_edge("ask", "formal")
    graph.add_edge("formal", END)
    flow = assemble("script.check", ctx.goal, graph, prepare=lambda _: {"private": "其他资料"},
                    feedback=lambda _: ae.ExecutionFeedback(ctx.scope))
    action = consultation.Consultation("作者助手", "编辑", "核对衔接", ("句1",),
                                       frozenset({"查词"}), "给出建议即退出", review)
    host = replace(host, submissions={"request1": submission}, actions={ASK: action, START_JOB: carriers.Action("start_task", accept)},
                   authorized=frozenset({ASK, START_JOB}), refresh=refresh)
    return carriers.execute(flow, ctx, ae.ExecutionPolicy(3, 1, 0), host, request_id="request1")


def test_consultation_only_returns_advice():
    received = []
    result = run(received)
    assert [vars(item) for item in received] == [
        dict(goal="核对衔接", materials=("句1",), tools=frozenset({"查词"}),
             actions=frozenset({"read"}), exit_condition="给出建议即退出")]
    assert result.advice == ((ASK, ANSWER),)
    assert not result.receipts and not result.decision.outcome.adopted
    assert result.operation.total.settled == {"requests": 1}


@pytest.mark.parametrize("request_change,reason", [
    ({"tools": frozenset({"查词", "外发"})}, "不可扩大范围或工具权限"),
    ({"scope": frozenset({"甲", "乙"})}, "不可扩大范围或工具权限"),
    ({"actions": frozenset({"write"})}, "不可扩大动作权限"),
    ({"limits": {"requests": 4}}, "不可扩大委派额度"),
    ({"actions": frozenset()}, "invalid_consultation"),
    ({"limits": None}, "invalid_consultation"),
    (None, "invalid_consultation"),
])
def test_expansion_never_reaches_specialist(request_change, reason):
    received = []
    result = run(received, replace(REQUEST, **request_change) if request_change else None)
    assert result.decision.reason == reason
    assert not received and not result.receipts and not result.advice


def test_specialist_cannot_delegate_again():
    received = []
    result = run(received, answer=consultation.Forward("校对"))
    assert len(received) == 1
    assert result.decision.reason == "自主委派最多一层"
    assert not result.receipts and not result.advice


@pytest.mark.parametrize("approved", [False, True])
def test_conversion_requires_new_approval_and_business_receipt(approved):
    received = []
    result = run(received, convert=True, approved=approved)
    assert result.advice == ((ASK, ANSWER),)
    assert received[1:] == ([START_JOB] if approved else [])
    assert result.receipts == (("已受理-job1",) if approved else ())
    assert result.decision.reason == ("goal_met" if approved else "approval_denied")
    assert not result.tasks


def test_specialist_cannot_request_a_formal_action_as_its_answer():
    received = []
    result = run(received, answer=START_JOB, convert=True, approved=True)
    assert len(received) == 1
    assert result.decision.reason == "invalid_advice"
    assert not result.receipts and not result.advice


def test_ordinary_subgraph_reuses_reference_without_consultation():
    ctx = material("甲", "op1")
    host = host_for(ctx)
    read = host.submissions["request1"].steps[0]
    received = []

    def reuse(state, runtime: Runtime):
        return {"ref": runtime.context.perform(read)}

    def verify(state):
        received.append(state["ref"])
        return state

    child = StateGraph(dict)
    child.add_node("reuse", reuse)
    child.add_edge(START, "reuse")
    child.add_edge("reuse", END)
    graph = StateGraph(dict)
    graph.add_node("child", child.compile())
    graph.add_node("verify", verify)
    graph.add_edge(START, "child")
    graph.add_edge("child", "verify")
    graph.add_edge("verify", END)
    flow = assemble("script.check", ctx.goal, graph, prepare=lambda _: {},
                    feedback=lambda _: ae.ExecutionFeedback(ctx.scope))
    host = replace(host, actions={read: carriers.Action("read", lambda step: step.result_ref)},
                   authorized=frozenset({read}), refresh=lambda _: carriers.Facts(host.eligibility, host.basis))
    result = carriers.execute(flow, ctx, ae.ExecutionPolicy(3, 0, 0), host, request_id="request1")
    assert received == ["甲-正文"]
    assert not result.advice and not result.blocked
    assert result.operation.total.settled == {"requests": 1}
