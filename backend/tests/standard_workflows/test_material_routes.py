"""合成材料按段核对，允许读取当前范围和既有结论，不允许外发或采用。"""

from dataclasses import dataclass
from operator import or_
from typing import Annotated, TypedDict

import pytest
from langgraph.graph import END, START, StateGraph
from langgraph.types import Send

from app import agent_execution as ae
from app.core.identity import Principal
from app.standard_workflows import assemble


@dataclass(frozen=True)
class Paragraph:
    divided: bool | None
    judgment: str | None = None


def run(flow, basis, *refs):
    scope = frozenset(refs)
    context = ae.ExecutionContext(
        principal=Principal(
            user={"user_id": "writer", "display_name": "创作者"},
            membership={"tenant_id": "studio", "is_tenant_admin": False},
        ),
        carrier="request", carrier_id=basis, operation_id=basis, goal="分段核对",
        scope=scope, authorized_scope=scope, basis=basis,
    )
    return flow.run(context, ae.ExecutionPolicy(requests=1, tools=0, corrections=0))


def test_same_definition_selects_only_required_work_and_joins_once():
    received = []
    flow = material_flow({
        "divided": {"a": Paragraph(True)},
        "plain": {"b": Paragraph(False), "c": Paragraph(False)},
        "mixed": {"a": Paragraph(True), "b": Paragraph(False), "c": Paragraph(False),
                  "outside": Paragraph(True)},
    }, received)
    for basis, refs, expected in [
        ("divided", ("a",), [("核对已有", "a")]),
        ("plain", ("b", "c"), [("补分场", "b"), ("补分场", "c")]),
        ("mixed", ("a", "b", "c"), [("核对已有", "a"), ("补分场", "b"), ("补分场", "c")]),
    ]:
        received.clear()
        decision = run(flow, basis, *refs)
        assert sorted(received[:-1]) == sorted(expected)
        assert received[-1] == ("核验", frozenset(refs))
        assert (decision.action, decision.reason) == ("finish", "goal_met")
        assert decision.outcome.completed == frozenset(refs)
        assert not decision.outcome.adopted


class Material(TypedDict):
    context: ae.ExecutionContext
    handled: Annotated[frozenset[str], or_]
    feedback: ae.ExecutionFeedback


def material_flow(drafts, received):
    actions = ("核对已有", "补分场")

    def choose(paragraph):
        if paragraph.divided is None:
            return paragraph.judgment if paragraph.judgment in actions else "人工确认"
        direct = "核对已有" if paragraph.divided else "补分场"
        return direct if paragraph.judgment in (None, direct) else "人工确认"

    def route(state: Material):
        context = state["context"]
        draft = drafts[context.basis]
        return [
            Send(choose(draft.get(ref, Paragraph(None))), ref)
            for ref in context.scope
        ]

    def receiver(action):
        def handle(ref: str):
            received.append((action, ref))
            return {"handled": frozenset() if action == "人工确认" else frozenset({ref})}
        return handle

    def review(state: Material):
        context, handled = state["context"], state["handled"]
        received.append(("核验", handled))
        findings = tuple(ae.Finding(
            ae.Problem(context.goal, ref, "分场", "已处理", context.basis),
            "resolved", "段落已核验",
        ) for ref in handled)
        return {"feedback": ae.ExecutionFeedback(
            handled, findings=findings, deliverable=handled,
            gaps=tuple(ae.GoalGap(ref, "分场判断不确定", context.basis, "人工确认")
                       for ref in context.scope - handled),
        )}

    graph = StateGraph(Material)
    graph.add_node("核验", review)
    branches = [*actions, "人工确认"]
    for action in branches:
        graph.add_node(action, receiver(action))
        graph.add_edge(action, "核验")
    graph.add_conditional_edges(START, route, branches)
    graph.add_edge("核验", END)
    return assemble("script.material", "分段核对", graph,
                    prepare=lambda context: {"context": context},
                    feedback=lambda state: state["feedback"])


def test_semantic_choice_reuses_supplied_judgments_without_other_actions():
    received = []
    flow = material_flow({"semantic": {
        "a": Paragraph(None, "核对已有"),
        "b": Paragraph(None, "补分场"),
    }}, received)
    decision = run(flow, "semantic", "a", "b")
    assert sorted(received[:-1]) == sorted([("核对已有", "a"), ("补分场", "b")])
    assert received[-1] == ("核验", frozenset({"a", "b"}))
    assert decision.outcome.goal_met


@pytest.mark.parametrize("paragraph", [
    Paragraph(None), Paragraph(True, "补分场"), Paragraph(None, "核验"),
    Paragraph(False, "采用"),
], ids=["unknown", "conflict", "skip-to-review", "illegal"])
def test_unresolved_choice_only_requests_human_review(paragraph):
    received = []
    flow = material_flow({"unclear": {"a": paragraph}}, received)
    decision = run(flow, "unclear", "a")
    assert received == [("人工确认", "a"), ("核验", frozenset())]
    assert (decision.action, decision.reason) == ("finish", "unresolved")
    assert decision.outcome.pending == {"a"}
    assert not decision.outcome.completed and not decision.outcome.deliverable
    assert decision.outcome.feedback.gaps == (
        ae.GoalGap("a", "分场判断不确定", "unclear", "人工确认"),
    )


def test_missing_paragraph_stays_pending_without_blocking_known_work():
    received = []
    flow = material_flow({"incomplete": {"a": Paragraph(True)}}, received)
    decision = run(flow, "incomplete", "a", "b")
    assert sorted(received[:-1]) == sorted([("核对已有", "a"), ("人工确认", "b")])
    assert received[-1] == ("核验", frozenset({"a"}))
    assert decision.outcome.pending == {"b"}
    assert decision.outcome.completed == {"a"}
    assert not decision.outcome.goal_met
