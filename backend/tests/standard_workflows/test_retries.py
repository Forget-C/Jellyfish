"""A-05、F-06。仅授权核验甲，禁止多层重发和结束确认。"""

from dataclasses import replace

import pytest
from langgraph.graph import END, START, StateGraph
from langgraph.runtime import Runtime

from app import agent_execution as ae
from app.standard_workflows import assemble, metering
from tests.standard_workflows.test_carriers import material
from tests.standard_workflows.test_metering import goal, run

PROBLEM = ae.Problem("核对材料", "甲", "正文", "矛盾", "v1")


def retry_goal(received, kind="correction", actor="workflow"):
    item = goal(replace(material("甲", "op1"), supports_tools=True), received, used=0)
    step, = item.host.authorized
    action = item.host.actions[step]
    work = action.work
    event = "failed"
    if kind == "correction":
        work = replace(work, correction=ae.Correction("一", "semantic", frozenset({PROBLEM})))
        event = "saved"
    elif kind == "adjustment":
        work = replace(work, ref=replace(work.ref, kind="tool"), tool_value="evidence")
        event = "executed"

    def receive(ref):
        received.append(ref)
        return (event,)

    action = replace(action, work=work, receive=receive, retry=metering.Retry(kind, PROBLEM))
    facts = replace(item.host.refresh(step), retry_actor=actor, tool_value=work.tool_value)
    limits = {"requests": 3, "tools": 1, "corrections": 1}
    operation = replace(item.host.operations["op1"], total=ae.BudgetLayer(limits))
    host = replace(item.host, actions={step: action}, operations={"op1": operation}, refresh=lambda _: facts)
    return replace(item, host=host, policy=ae.ExecutionPolicy(**limits))


@pytest.mark.parametrize("kind,owner,event,usage", [
    ("technical", "adapter", "failed", {"requests": 1}),
    ("adjustment", "specialist", "executed", {"tools": 1}),
    ("correction", "workflow", "saved", {"requests": 1, "corrections": 1}),
])
def test_unique_retry_owner(kind, owner, event, usage):
    received = []
    for actor in ("workflow", "specialist", "adapter", "assistant"):
        result, = run(retry_goal(received, kind, actor))
        if actor == owner:
            assert result.receipts == (event,)
            assert result.operation.total.settled == usage
        else:
            assert result.decision.reason == "retry_owner_mismatch"
            assert not result.receipts and not result.operation
    assert len(received) == 1


@pytest.mark.parametrize("complete", [True, False])
def test_conditional_correction_exits_at_verified_goal_or_original_limit(complete):
    received = []
    item = retry_goal(received)
    step, = item.host.authorized
    other = replace(step, name="再核")
    submission = replace(item.host.submissions["request1"], steps=(step, other))

    def revise(state, runtime: Runtime):
        receipt = runtime.context.perform((step, other)[state["index"]])
        return {"index": state["index"] + 1, "done": complete and receipt == "saved", "receipt": receipt}

    graph = StateGraph(dict)
    graph.add_node("revise", revise)
    graph.add_edge(START, "revise")
    graph.add_conditional_edges("revise", lambda s: END if s["done"] or not s["receipt"] else "revise")
    flow = assemble("script.check", item.context.goal, graph, prepare=lambda _: {"index": 0},
                    feedback=lambda s: ae.ExecutionFeedback(item.context.scope if s["done"] else frozenset()))
    graph.add_edge("revise", "revise")
    with pytest.raises(ValueError, match="固定调用循环"):
        assemble("script.check", item.context.goal, graph, prepare=flow.prepare, feedback=flow.feedback)

    finding = ae.Finding(PROBLEM, "resolved" if complete else "counterevidence", "新证")
    first = replace(item.host.actions[step], review=lambda _: ae.Query(PROBLEM, (finding,)))
    second = replace(first, work=replace(first.work, ref=replace(first.work.ref, call_id="next"),
                                         correction=replace(first.work.correction, diagnosis_id="二")))
    host = replace(item.host, submissions={"request1": submission}, actions={step: first, other: second},
                   authorized=frozenset(submission.steps))
    result, = run(replace(item, flow=flow, host=host))
    assert received == [first.work.ref]
    assert result.receipts == ("saved",)
    assert result.operation.total.settled == {"requests": 1, "corrections": 1}
    assert result.decision.reason == ("goal_met" if complete else "exhausted")
    assert result.next_actor == (None if complete else "worker")


@pytest.mark.parametrize("change", ["wording", "counterevidence", "dependency_released", "stopped", "complete"])
def test_reentry_requires_new_evidence_and_outstanding_work(change):
    received = []
    item = retry_goal(received)
    step, = item.host.authorized
    action = item.host.actions[step]
    problem = PROBLEM
    if change == "dependency_released":
        problem = replace(problem, dependencies=frozenset({"答复"}))
        correction = replace(action.work.correction, problems=frozenset({problem}))
        action = replace(action, work=replace(action.work, correction=correction),
                         retry=replace(action.retry, problem=problem))
    diagnosis = ae.Finding(problem, "diagnosis", label="原措辞")
    history = ae.Exploration().observe("原入口", (ae.Query(problem, (diagnosis,)),))
    for _ in range(2):
        history = history.observe("原入口", (ae.Query(problem),))
    evidence = ae.Finding(problem, "counterevidence", "乙证词")
    if change == "complete":
        evidence = ae.Finding(problem, "resolved")
    if change == "wording":
        evidence = replace(diagnosis, label="换措辞")
    if change == "dependency_released":
        evidence = ae.Finding(problem, "dependency_released", "答复")
    feedback = ae.ExecutionFeedback(item.context.scope if change == "complete" else frozenset(),
                                    findings=(evidence,))
    action = replace(action, retry=replace(action.retry, evidence=evidence), feedback=feedback)
    facts = item.host.refresh(step)
    if change == "stopped":
        facts = replace(facts, eligibility=replace(facts.eligibility, stopped_turn="turn1"))
    host = replace(item.host, actions={step: action}, refresh=lambda _: facts, histories={"op1": history})
    result, = run(replace(item, host=host))
    if change in ("counterevidence", "dependency_released"):
        assert received == [action.work.ref]
        assert not result.exploration.stopped
        assert result.operation.total.settled == {"requests": 1, "corrections": 1}
    else:
        assert not received and not result.receipts
        if change == "complete":
            assert result.next_actor is None
        assert result.decision.reason == {"wording": "no_progress", "stopped": "reply_stopped",
                                          "complete": "goal_met"}[change]
        assert result.exploration.stopped == {problem: "no_progress"}


def test_empty_query_survives_switch_to_task_and_missing_owner_is_rejected():
    received = []
    item = retry_goal(received)
    step, = item.host.authorized
    action = item.host.actions[step]
    missing = replace(action, retry=None)
    rejected, = run(replace(item, host=replace(item.host, actions={step: missing})))
    assert rejected.decision.reason == "retry_owner_mismatch"
    assert not received
    first = replace(action, review=lambda _: ae.Query(PROBLEM))
    prior, = run(replace(item, host=replace(item.host, actions={step: first})))
    assert prior.exploration.misses == {PROBLEM: 1}
    task = replace(item.context, carrier="task", carrier_id="job", claim_id="claim1")
    work = replace(action.work, ref=replace(action.work.ref, owner="claim1", call_id="rephrase"))
    host = replace(item.host, histories={"op1": prior.exploration}, operations={"op1": prior.operation},
                   actions={step: replace(action, work=work)})
    result, = run(replace(item, context=task, host=host))
    assert result.decision.reason == "no_progress"
    assert result.decision.scope == task.scope
    assert result.exploration.misses == {PROBLEM: 1}
    assert not result.operation and received == [first.work.ref]
