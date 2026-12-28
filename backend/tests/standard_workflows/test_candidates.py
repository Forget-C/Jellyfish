"""摄影仅能参考美术通道尺寸，正式使用须另核采用回执。"""

from dataclasses import replace

import pytest
from langgraph.graph import END, START, StateGraph
from langgraph.runtime import Runtime

from app import agent_execution as ae
from app.standard_workflows import assemble, carriers
from tests.standard_workflows.test_carriers import POLICY, host_for, material

PIN = carriers.Source("甲", "美术", "r2", "v1", "通道尺寸")


def photograph(events, purpose, *, kind="candidate", **metadata):
    ctx = material("甲", "op1")
    host = host_for(ctx)
    step = carriers.Step("摄影", "甲", "参考", source=PIN, purpose=purpose)
    submission = replace(host.submissions["request1"], steps=(step,))

    def resolve(pin):
        def load():
            events.append(pin)
            return "2m"
        return carriers.Material(pin, load, kind=kind, **metadata)

    def read(state, runtime: Runtime):
        value = runtime.context.read(step)
        if value:
            events.append(value)
        return state

    graph = StateGraph(dict)
    graph.add_node("camera", read)
    graph.add_edge(START, "camera")
    graph.add_edge("camera", END)
    flow = assemble("script.check", ctx.goal, graph, prepare=lambda _: {"checked": True},
                    feedback=lambda _: ae.ExecutionFeedback(ctx.scope))
    host = replace(host, submissions={"request1": submission}, resolve=resolve,
                   authorized=frozenset({step}), refresh=lambda _: carriers.Facts(host.eligibility, host.basis))
    return carriers.execute(flow, ctx, POLICY, host, request_id="request1")


def test_candidate_requires_explicit_collaboration():
    events = []
    denied = photograph(events, "source")
    assert denied.decision.reason == "purpose_mismatch"
    assert events == []
    result = photograph(events, "collaboration")
    assert events == [PIN, "2m"]
    assert result.reused == (PIN,)
    assert result.uses[0].purpose == "collaboration"
    assert result.uses[0].source == PIN
    assert result.uses[0].kind == "candidate"
    assert not result.decision.outcome.adopted


ORIGIN = material("甲", "art")
RECEIPT = ae.AdoptionReceipt("art", "turn", "turn1", "甲", "v1", "r2", "saved")


@pytest.mark.parametrize("receipt", [
    None, replace(RECEIPT, scope="乙"), replace(RECEIPT, after="r1"),
    replace(RECEIPT, carrier_id="wrong"), replace(RECEIPT, receipt_id=""),
])
def test_checked_candidate_needs_matching_adoption(receipt):
    events = []
    result = photograph(events, "formal", origin=ORIGIN, adoption=receipt)
    assert result.decision.reason == "adoption_required"
    assert not result.decision.outcome and events == []
    accepted = photograph(events, "formal", origin=ORIGIN, adoption=RECEIPT)
    assert events == [PIN, "2m"]
    assert accepted.uses[0].adoption == RECEIPT
    assert accepted.uses[0].kind == "candidate"
    assert accepted.receipts == ()
    assert not accepted.decision.outcome.adopted


@pytest.mark.parametrize("kind", ["formal", "check", "progress", "execution_receipt", "todo"])
def test_purpose_specific_inputs(kind):
    events = []
    result = photograph(events, "formal", kind=kind, origin=ORIGIN, adoption=RECEIPT)
    if kind == "formal":
        assert result.decision.reason == "goal_met"
        assert result.uses[0].adoption == RECEIPT
        assert events == [PIN, "2m"]
        events.clear()
        assert photograph(events, "formal", kind=kind).decision.reason == "adoption_required"
        assert events == []
    else:
        assert result.decision.reason == "purpose_mismatch"
        assert events == []
        specific = photograph(events, kind, kind=kind)
        assert events == [PIN, "2m"]
        assert specific.uses[0].purpose == kind
        assert specific.uses[0].adoption is None
