"""独立原生导出验收。流程只用已知来源和确定性接收方。"""

from dataclasses import replace
from threading import Event
from typing import TypedDict

from langgraph.graph import END, START, StateGraph
from langgraph.runtime import Runtime
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter

from app import agent_execution as ae
from app import observability
from app.standard_workflows import assemble, carriers as c
from tests.standard_workflows.test_carriers import POLICY, host_for, material
from tests.standard_workflows.test_requirements import FIRST, LAST, PIN, SOURCE


class Review(TypedDict):
    draft: str
    first: bool
    last: bool
    complete: bool


def run(available=True):
    ctx = material("甲", "op1")
    host = host_for(ctx)
    received = []
    started, delivered = Event(), Event()

    def receive(step):
        received.append(step)
        if step == LAST:
            delivered.set()
        return step.result_ref

    def first(state, runtime: Runtime):
        started.set()
        assert delivered.wait(5)
        return {"first": bool(runtime.context.perform(FIRST))}

    def last(state, runtime: Runtime):
        assert started.wait(5)
        return {"last": bool(runtime.context.perform(LAST))}

    graph = StateGraph(Review)
    graph.add_node("first", first)
    graph.add_node("last", last)
    graph.add_node("join", lambda state: {"complete": state["first"] and state["last"]})
    graph.add_edge(START, "first")
    graph.add_edge(START, "last")
    graph.add_edge(["first", "last"], "join")
    graph.add_edge("join", END)
    flow = assemble("script.check", ctx.goal, graph, prepare=lambda _: {"draft": "private-marker"},
                    feedback=lambda state: ae.ExecutionFeedback(ctx.scope if state["complete"] else frozenset()))
    submission = replace(host.submissions["request1"], steps=(FIRST, LAST, SOURCE))
    requirement = c.Requirement("原文", ((SOURCE, 1),), waiting_for="private-marker")
    host = replace(host, submissions={"request1": submission}, authorized=frozenset(submission.steps),
                   requirements={FIRST: (requirement,)},
                   resolve=({PIN: c.Material(PIN, lambda: None)} if available else {}).get,
                   actions={step: c.Action("read", receive) for step in (FIRST, LAST)},
                   refresh=lambda _: c.Facts(host.eligibility, host.basis))
    result = c.execute(flow, ctx, POLICY, host, request_id="request1")
    return result, received


def observe(available=True):
    expected, actions = run(available)
    sink = InMemorySpanExporter()
    provider = observability._provider("workflow", sink)
    try:
        with observability.trace_workflows(provider, nodes={"first", "last", "join"}):
            actual, received = run(available)
    finally:
        provider.shutdown()
    assert received == actions
    assert actual == expected
    spans = sink.get_finished_spans()
    assert all("private-marker" not in span.to_json() for span in spans)
    nodes = {s.attributes["workflow.node"]: s for s in spans if "workflow.node" in s.attributes}
    root, = (s for s in spans if s.name == "workflow.run")
    assert all(s.parent == root.context for s in nodes.values())
    assert all(s.attributes.get("openinference.span.kind") != "LLM" for s in spans)
    return expected, actions, nodes


def test_parallel_join():
    expected, actions, nodes = observe()
    assert actions == [LAST, FIRST]
    assert expected.dependencies[0].selected == SOURCE
    assert expected.decision.outcome.goal_met
    first, last, join = (nodes[name] for name in ("first", "last", "join"))
    assert first.parent == last.parent == join.parent
    assert max(first.start_time, last.start_time) <= min(first.end_time, last.end_time)
    assert max(first.end_time, last.end_time) <= join.start_time
    assert first.attributes["workflow.dependencies"] == ("satisfied",)
    assert first.attributes["workflow.received"] == last.attributes["workflow.received"] == 1


def test_local_wait():
    expected, actions, nodes = observe(False)
    assert actions == [LAST]
    assert not expected.decision.outcome.goal_met
    assert expected.dependencies[0].status == "waiting"
    assert nodes["first"].attributes["workflow.dependencies"] == ("waiting",)
    assert "workflow.received" not in nodes["first"].attributes
    assert nodes["last"].attributes["workflow.received"] == 1
