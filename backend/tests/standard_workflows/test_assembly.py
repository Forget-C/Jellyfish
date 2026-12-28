"""仅核对获准选段，两个宿主共享定义。禁止写入、采用或外发。"""

from dataclasses import replace
from typing import TypedDict

import pytest
from langgraph.graph import END, START, StateGraph

from app import agent_execution as ae
from app.standard_workflows import Definition, assemble_catalog
from tests.standard_workflows.test_selection import POLICY, REQUEST, SELECTION


class Review(TypedDict):
    context: ae.ExecutionContext
    checked: frozenset[str]


def review(received):
    def check(state: Review):
        context = state["context"]
        received.append((context.carrier, context.scope))
        return {"checked": context.scope}

    def build(targets):
        private = StateGraph(Review)
        private.add_node("check", check)
        private.add_edge(START, "check")
        private.add_edge("check", END)
        graph = StateGraph(Review)
        graph.add_node("local", private.compile())
        graph.add_edge(START, "local")
        graph.add_edge("local", END)
        return graph

    return Definition(
        "script.review", REQUEST.goal, build,
        prepare=lambda context: {"context": context},
        feedback=lambda state: ae.ExecutionFeedback(state["checked"], deliverable=state["checked"]),
    )


def test_hosts_share_business_identity_but_only_receive_their_own_selection():
    received = []
    definition = review(received)
    other = replace(definition, name="script.other")
    second = frozenset({"paragraph-3"})
    decisions = []
    for carrier, scope, menu in [
        ("request", SELECTION, [(definition, "检查", "模型甲"), (other, "其他", "")]),
        ("turn", second, [(other, "其他", ""), (definition, "Review", "模型乙")]),
    ]:
        catalog = assemble_catalog(item for item, _, _ in menu)
        assert set(catalog) == {"script.review", "script.other"}
        flow = catalog["script.review"]
        assert flow.name == "script.review"
        context = replace(REQUEST, carrier=carrier, scope=scope, authorized_scope=scope,
                          carrier_id=carrier, operation_id=carrier, basis=carrier)
        decisions.append(flow.run(context, POLICY))
    assert received == [("request", SELECTION), ("turn", second)]
    assert [(d.reason, d.outcome.completed) for d in decisions] == [
        ("goal_met", SELECTION), ("goal_met", second),
    ]


def test_duplicate_identity_rejected_before_execution():
    received = []
    definition = review(received)
    with pytest.raises(ValueError, match="重复.*script.review"):
        assemble_catalog([definition, replace(definition, goal="其他")])
    assert received == []


@pytest.mark.parametrize(("calls", "reverse", "reason"), [
    ({"missing": REQUEST.goal}, {}, "script.review.*缺少.*missing"),
    ({"script.other": "采用"}, {}, "script.review.*script.other.*目标.*采用"),
    ({"script.review": REQUEST.goal}, {}, "循环.*script.review"),
    ({"script.other": REQUEST.goal}, {"script.review": REQUEST.goal},
     "循环.*script.(review|other).*script.(other|review)"),
])
def test_invalid_fixed_call_graph(calls, reverse, reason):
    received = []
    definition = review(received)
    with pytest.raises(ValueError, match=reason):
        assemble_catalog([
            replace(definition, calls=calls),
            replace(definition, name="script.other", calls=reverse),
        ])
    assert received == []


@pytest.mark.parametrize(("destination", "reason"), [
    ("absent", "script.review.*absent"),
    ("read", "script.review.*循环.*read"),
])
def test_invalid_local_edge(destination, reason):
    received = []

    def build(targets):
        graph = StateGraph(Review)
        graph.add_node("read", lambda state: received.append(state))
        graph.add_edge(START, "read")
        graph.add_edge("read", destination)
        return graph

    with pytest.raises(ValueError, match=reason):
        assemble_catalog([replace(review(received), build=build)])
    assert received == []


def test_input_contract_rejects_wrong_object_before_reading():
    received = []

    def prepare(context):
        if any(not ref.startswith("paragraph-") for ref in context.scope):
            raise ValueError("scope 要求选段")
        return {"context": context}

    flow = assemble_catalog([replace(review(received), prepare=prepare)])["script.review"]
    wrong = frozenset({"scene-1"})
    with pytest.raises(ValueError, match="script.review.*scope"):
        flow.run(replace(REQUEST, scope=wrong, authorized_scope=wrong), POLICY)
    assert received == []
    assert flow.run(REQUEST, POLICY).reason == "goal_met"
    assert received == [("request", SELECTION)]


@pytest.mark.parametrize(("changes", "reason"), [
    ({"name": "  "}, "标识"),
    ({"goal": ""}, "script.review.*目标"),
    ({"feedback": None}, "script.review.*feedback"),
    ({"prepare": None}, "script.review.*prepare"),
    ({"build": None}, "script.review.*build"),
    ({"prepare": lambda arg, missing: None}, "script.review.*prepare"),
    ({"feedback": lambda: None}, "script.review.*feedback"),
])
def test_incomplete_contract_rejected_before_start(changes, reason):
    received = []
    with pytest.raises(ValueError, match=reason):
        assemble_catalog([replace(review(received), **changes)])
    assert received == []


@pytest.mark.parametrize("change", ["user", "tenant", "narrowed_scope", "missing_principal"])
def test_standalone_child_inherits_current_caller(change):
    received = []
    child = review(received)
    ctx = REQUEST
    if change == "narrowed_scope":
        ctx = replace(ctx, authorized_scope=SELECTION | {"other"})
    principal = ctx.principal
    if change == "missing_principal":
        principal = None
    if change == "user":
        principal = principal.model_copy(update={"user": principal.user.model_copy(update={"user_id": "other"})})
    if change == "tenant":
        membership = principal.membership.model_copy(update={"tenant_id": "other"})
        principal = principal.model_copy(update={"membership": membership})

    def parent(name, target, target_ctx):
        def build(targets):
            def check(state: Review):
                decision = targets[target.name].run(target_ctx, POLICY)
                received.append(decision.reason)
                return {"checked": frozenset()}

            return StateGraph(Review).add_node("check", check).add_edge(START, "check").add_edge("check", END)
        return replace(child, name=name, build=build, calls={target.name: target.goal})

    middle = parent("middle", child, replace(ctx, principal=principal))
    root = parent("root", middle, REQUEST)
    assemble_catalog([child, middle, root])["root"].run(ctx, POLICY)
    reason = "invalid_context" if change == "missing_principal" else "origin_mismatch"
    assert received == [reason, "unresolved"]


def test_declared_target_after_finite_local_correction():
    received = []
    policy = replace(POLICY, corrections=1)

    def build(targets):
        def normalize(state: Review):
            if "checked" not in state:
                received.append(("发现引用缺失", state["context"].scope))
                return {"checked": frozenset()}
            pending = state["context"].scope - state["checked"]
            if pending:
                received.append(("修正引用", pending))
                return {"checked": pending}
            return {}

        def validate(state: Review):
            decision = targets["script.review"].run(state["context"], policy)
            return {"checked": decision.outcome.completed}

        graph = StateGraph(Review)
        graph.add_node("normalize", normalize)
        graph.add_node("validate", validate)
        graph.add_edge(START, "normalize")
        graph.add_conditional_edges(
            "normalize", lambda state: "validate" if state["checked"] else "normalize",
            ["normalize", "validate"],
        )
        graph.add_edge("validate", END)
        return graph

    target = review(received)
    caller = replace(target, name="script.normalize", build=build, calls={target.name: REQUEST.goal})
    catalog = assemble_catalog([caller, target])
    result = catalog["script.normalize"].run(REQUEST, policy)
    assert (result.reason, result.outcome.completed) == ("goal_met", SELECTION)
    assert received == [
        ("发现引用缺失", SELECTION), ("修正引用", SELECTION), ("request", SELECTION),
    ]


def test_unconditional_join_cycle_is_rejected_before_start():
    def build(targets):
        graph = StateGraph(Review)
        for name in ("left", "right", "join"):
            graph.add_node(name, lambda _: {})
        for name in ("left", "right"):
            graph.add_edge(START, name)
            graph.add_edge("join", name)
        graph.add_edge(["left", "right"], "join")
        return graph

    with pytest.raises(ValueError, match="循环.*join"):
        assemble_catalog([replace(review([]), build=build)])
