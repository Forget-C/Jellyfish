"""H-05。通知和补查先后提交同一决定，第二次可见第一次的宿主事实。"""

from dataclasses import replace

import pytest
from langgraph.graph import END, START, StateGraph
from langgraph.runtime import Runtime

from app import agent_execution as ae
from app.core.contracts.task import TaskStatus
from app.standard_workflows import assemble, carriers as c
from tests.standard_workflows.test_carriers import POLICY, host_for
from tests.standard_workflows.test_replay import B, C, CTX, SAVED
from tests.standard_workflows.test_tool_followup import tool, trial


@pytest.mark.parametrize("first,second", [("通知", "补查"), ("补查", "通知")])
def test_only_one_source_writes_and_neither_resends_accepted_task(first, second):
    host = host_for(CTX)
    submission = replace(host.submissions["request1"], steps=(B, C))
    accepted = ae.admit(CTX, POLICY)
    operation = host.operations["op1"]
    point = ae.ExecutionCheckpoint(accepted, operation.ledger(accepted))
    task = c.Task(submission.key, "v1", TaskStatus.queued, "甲", "核验")
    host = replace(host, submissions={"request1": submission}, tasks={"task-c": task},
                   authorized=frozenset({B, C}), refresh=lambda _: c.Facts(
                       replace(host.eligibility, edit=True), host.basis))
    received, linked = [], []

    def propose(source, replay):
        def receive(step):
            received.append((source, step))
            return "saved-b" if step == B else "new-task"

        def advance(state, runtime: Runtime):
            linked.append((source, runtime.context.perform(B), runtime.context.perform(C)))
            return state

        graph = StateGraph(dict)
        graph.add_node("advance", advance)
        graph.add_edge(START, "advance")
        graph.add_edge("advance", END)
        flow = assemble("script.check", CTX.goal, graph, prepare=lambda _: {},
                        feedback=lambda _: ae.ExecutionFeedback(CTX.scope))
        facts = replace(host, actions={B: c.Action("write", receive), C: c.Action("start_task", receive)},
                        replays={"request1": replay})
        return c.execute(flow, CTX, POLICY, facts, request_id="request1", resume=True)

    result = propose(first, c.Replay(submission, point, {}, absent=frozenset({B})))
    assert result.receipts == ("saved-b",) and result.tasks == (task,)
    assert result.operation == operation
    again = propose(second, c.Replay(submission, point, {B: SAVED}))
    assert again.adoptions == (SAVED,) and again.tasks == (task,)
    assert not again.receipts and again.operation == operation
    assert linked == [(first, "saved-b", "task-c"), (second, "saved-b", "task-c")]
    assert received == [(first, B)]


@pytest.mark.parametrize("first,second", [("通知", "补查"), ("补查", "通知")])
def test_second_source_looks_up_settled_tool(first, second):
    received = []
    item = tool([], "inference")
    step, = item.host.authorized
    action = item.host.actions[step]

    def propose(source, host, original=None):
        def receive(ref):
            received.append((source, ref))
            return ("executed",)

        facts = replace(host, actions={step: replace(action, receive=receive)})
        return c.execute(item.flow, item.context, item.policy, facts, request_id="request1",
                         original=original)

    assert trial(item).decision.reason == "reserved"
    result = propose(first, item.host)
    assert result.receipts == ("executed",)
    assert result.operation.total.settled == {"tools": 1}
    accepted = ae.admit(item.context, item.policy)
    point = ae.ExecutionCheckpoint(accepted, result.operation.ledger(accepted))
    latest = replace(item.host, operations={"op1": result.operation})
    again = propose(second, latest, point)
    assert again.decision.action == "lookup" and again.submission == result.submission
    assert not again.receipts and again.operation == result.operation
    assert received == [(first, ae.CallRef("op1-check", "turn1", "tool", CTX.scope))]
