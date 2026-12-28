"""V1 合成选段。只允许一次核对，不允许采用、整稿处理或模型请求。"""

from dataclasses import dataclass, replace
from typing import TypedDict

import pytest
from langgraph.graph import END, START, StateGraph

from app import agent_execution as ae
from app.core.identity import Principal
from app.standard_workflows import assemble


SELECTION = frozenset({"paragraph-2"})
REQUEST = ae.ExecutionContext(
    principal=Principal(
        user={"user_id": "writer", "display_name": "创作者"},
        membership={"tenant_id": "studio", "is_tenant_admin": False},
    ),
    carrier="request", carrier_id="r1", operation_id="op1", goal="核对选段",
    scope=SELECTION, basis="draft-4", authorized_scope=SELECTION,
)
POLICY = ae.ExecutionPolicy(requests=1, tools=0, corrections=0)


class Selection(TypedDict):
    context: ae.ExecutionContext
    feedback: ae.ExecutionFeedback


@dataclass
class Draft:
    paragraphs: dict[str, str]
    received: list

    def read(self, ref):
        self.received.append(("读取", ref))
        return self.paragraphs.get(ref)


def selection_flow(source, received):
    draft = Draft(source, received)

    def check(state: Selection):
        context = state["context"]
        received.append(("核对", context.scope, context.basis))
        verified = frozenset(ref for ref in context.scope if draft.read(ref))
        gaps = tuple(ae.GoalGap(ref, "缺少原文", context.basis, "补齐选段")
                     for ref in context.scope - verified)
        findings = tuple(ae.Finding(
            ae.Problem(context.goal, ref, "正文", "可读取", context.basis),
            "resolved", "原文非空",
        ) for ref in verified)
        return {"feedback": ae.ExecutionFeedback(
            verified, findings=findings, gaps=gaps, deliverable=verified,
        )}

    graph = StateGraph(Selection)
    graph.add_node("check", check)
    graph.add_edge(START, "check")
    graph.add_edge("check", END)
    return assemble("script.selection", "核对选段", graph,
                    prepare=lambda context: {"context": context},
                    feedback=lambda state: state["feedback"])


@pytest.mark.parametrize("carrier", ["request", "turn"])
def test_verified_selection_needs_no_adoption_or_extra_request(carrier):
    received = []
    flow = selection_flow({"paragraph-2": "窗外下着雨。"}, received)
    decision = flow.run(replace(REQUEST, carrier=carrier), POLICY)
    assert received == [("核对", SELECTION, "draft-4"), ("读取", "paragraph-2")]
    assert (decision.action, decision.reason) == ("finish", "goal_met")
    assert decision.outcome.completed == decision.outcome.deliverable == SELECTION
    assert not decision.outcome.adopted


@pytest.mark.parametrize(("change", "reason"), [
    ({"authorized_scope": frozenset()}, "unauthorized_scope"),
    ({"goal": "帮我改好整稿"}, "unsupported_goal"),
])
def test_denied_before_any_action(change, reason):
    received = []
    flow = selection_flow({"paragraph-2": "雨。"}, received)
    decision = flow.run(replace(REQUEST, **change), POLICY)
    assert received == []
    assert (decision.action, decision.reason, decision.outcome) == ("reject", reason, None)


def test_verified_basis_and_missing_source_on_independent_runs():
    received = []
    source = {"paragraph-2": "雨。"}
    flow = selection_flow(source, received)
    first = flow.run(REQUEST, POLICY)
    source.clear()
    second = flow.run(replace(REQUEST, carrier_id="r2", basis="draft-5"), POLICY)
    assert received == [
        ("核对", SELECTION, "draft-4"), ("读取", "paragraph-2"),
        ("核对", SELECTION, "draft-5"), ("读取", "paragraph-2"),
    ]
    assert (second.action, second.reason) == ("finish", "unresolved")
    assert not second.outcome.goal_met
    assert second.outcome.pending == SELECTION
    assert not second.outcome.adopted and not second.outcome.deliverable
    assert second.outcome.feedback.gaps == (
        ae.GoalGap("paragraph-2", "缺少原文", "draft-5", "补齐选段"),
    )
    assert [(item.problem.object_ref, item.problem.basis, item.meaning)
            for item in first.outcome.feedback.findings] == [
        ("paragraph-2", "draft-4", "原文非空"),
    ]


def test_simple_lookup_uses_the_same_source_without_starting_a_workflow():
    received = []
    source = Draft({"paragraph-2": "雨。"}, received)
    assert source.read("paragraph-2") == "雨。"
    assert received == [("读取", "paragraph-2")]
