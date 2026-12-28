"""E-05、E-06。仅允许校对甲及获准的有限重核，禁止回入祖先和重复外发。"""

from dataclasses import replace
from typing import TypedDict

import pytest
from langgraph.graph import END, START, StateGraph
from langgraph.runtime import Runtime

from app import agent_execution as ae
from app.standard_workflows import assemble, carriers as c
from tests.standard_workflows.test_carriers import host_for, material
from tests.standard_workflows.test_collaboration import DRAFT, NOTE, READ, collaborate
from tests.standard_workflows.test_entry import POLICY, review
from tests.standard_workflows.test_retries import PROBLEM, retry_goal


def test_sibling_branches_and_following_batch_reuse_specialist():
    received = []
    ctx = replace(material("甲", "op1"), supports_tools=True)
    host = host_for(ctx)
    steps = tuple(c.Step("校对", "甲", ref) for ref in ("首行", "末行", "附注"))

    def receive(brief):
        received.append((brief.materials, c.current_origin().path))
        return NOTE

    def branch(step):
        def check(state, runtime: Runtime):
            runtime.context.perform(step)
            return {}
        return check

    class State(TypedDict):
        ready: bool

    graph = StateGraph(State)
    for name, step in zip(("left", "right", "next"), steps):
        graph.add_node(name, branch(step))
    graph.add_edge(START, "left")
    graph.add_edge(START, "right")
    graph.add_edge(["left", "right"], "next")
    graph.add_edge("next", END)
    flow = assemble("script.check", ctx.goal, graph, prepare=lambda _: {"ready": True},
                    feedback=lambda _: ae.ExecutionFeedback(ctx.scope))
    submission = replace(host.submissions["request1"], steps=steps)
    bound = replace(host, submissions={"request1": submission}, authorized=frozenset(steps),
                    actions={step: c.Specialist("校对", "日期", (step.result_ref,), frozenset(), READ,
                                                "suggestion", receive) for step in steps},
                    refresh=lambda _: c.Facts(host.eligibility, host.basis))
    result = c.execute(flow, ctx, POLICY, bound, request_id="request1")
    assert set(result.advice) == {(step, NOTE) for step in steps}
    assert sorted(received[:2]) == sorted([((ref,), ("script.check",)) for ref in ("首行", "末行")])
    assert received[2:] == [(("附注",), ("script.check",))]
    assert c.current_origin() is None
    assert result.operation.total.settled == {"requests": 1}


def test_task_lookup_with_active_ancestor_keeps_original_submission():
    received = []
    flow, ctx, host = review(received)
    op = host.operations["op1"]
    accepted = ae.admit(ctx, POLICY)
    point = ae.ExecutionCheckpoint(accepted, op.ledger(accepted))
    origin = c.Origin((flow.name, "script.child"), op.key, "op1", ctx.authorized_scope)
    submission = replace(host.submissions["request1"], origin=origin)
    host = replace(host, submissions={"request1": submission}, handoff=origin)
    task = replace(ctx, carrier="task", carrier_id="job", claim_id="claim1")
    result = c.execute(flow, task, POLICY, host, request_id="request1", original=point)
    assert result.decision.action == "lookup"
    assert result.submission == submission and result.operation == op
    assert not received and not result.receipts


@pytest.mark.parametrize("alias,basis", [("核验", "v1"), ("复查", "v2")])
def test_return_from_specialist_preserves_advice(alias, basis):
    effects, attempts = [], []
    flow, ctx, host = review(effects)
    entry = c.RestrictedEntry(flow, replace(ctx, basis=basis),
                              POLICY, host, "request1", visible=True)
    tools = {"核验": entry, "复查": entry}

    def receive(brief):
        if brief.output == "candidate":
            return DRAFT
        attempts.append(tools[alias].call({"action": "submit"}))
        return NOTE

    result = collaborate(receive)
    assert [advice for _, advice in result.advice] == [DRAFT, NOTE]
    denied, = attempts
    assert denied.decision.reason == "recursive_workflow"
    assert denied.submission is denied.operation is None
    assert not effects and not denied.receipts


@pytest.mark.parametrize("case,reason", [
    ("new", "received"),
    ("wording", "no_progress"),
    ("scope", "unauthorized_scope"),
    ("claim", "claim_expired"),
    ("budget", "exhausted"),
])
def test_task_recheck_under_parent_keeps_original_limits(case, reason):
    received = []
    item = retry_goal(received)
    host = item.host
    task = replace(item.context, carrier="task", carrier_id="job", claim_id="claim1")
    step, = host.authorized
    action = host.actions[step]
    original = ae.Finding(PROBLEM, "diagnosis", label="原措辞")
    history = ae.Exploration().observe("原入口", (ae.Query(PROBLEM, (original,)),))
    for _ in range(2):
        history = history.observe("原入口", (ae.Query(PROBLEM),))
    assert history.stopped == {PROBLEM: "no_progress"}
    evidence = replace(original, label="换措辞")
    if case != "wording":
        evidence = ae.Finding(PROBLEM, "counterevidence", "乙证词")
    work = replace(action.work, ref=replace(action.work.ref, owner="claim1", call_id="new"))
    action = replace(action, work=work, retry=replace(action.retry, evidence=evidence),
                     feedback=ae.ExecutionFeedback(frozenset(), findings=(evidence,)))
    facts = host.refresh(step)
    if case == "scope":
        facts = replace(facts, eligibility=replace(facts.eligibility, scope=frozenset({"乙"})))
    if case == "claim":
        facts = replace(facts, eligibility=replace(facts.eligibility, current_claim="other"))
    op = host.operations["op1"]
    if case == "budget":
        op = replace(op, total=replace(op.total, settled={"corrections": 1, "requests": 1}))
    parent = c.Origin(("script.parent",), op.key, "op1", task.authorized_scope,
                      frozenset({(item.flow.name, item.flow.goal)}))
    submission = replace(host.submissions["request1"], origin=parent)
    bound = replace(host, operations={"op1": op}, histories={"op1": history},
                    submissions={"request1": submission}, handoff=parent, refresh=lambda _: facts,
                    actions={step: action})
    result = c.execute(item.flow, task, item.policy, bound, request_id="request1")
    assert result.decision.reason == reason
    if case == "new":
        assert received == [work.ref] and result.receipts == ("saved",)
        assert result.operation.total.settled == {"corrections": 1, "requests": 1}
        assert not result.exploration.stopped
    else:
        assert not received and not result.receipts
