"""E-03 仅允许宿主声明的编辑、校对接收各自材料和返回限定意见。"""

from dataclasses import replace

import pytest
from langgraph.graph import END, START, StateGraph
from langgraph.runtime import Runtime

from app import agent_execution as ae
from app.standard_workflows import assemble, carriers, consultation
from tests.standard_workflows.test_carriers import host_for, material
from tests.standard_workflows.test_consultation import REQUEST, run
from tests.standard_workflows.test_entry import POLICY, review

EDIT = carriers.Step("编辑", "甲", "草案")
CHECK = carriers.Step("校对", "甲", "意见")
READ = frozenset({"read"})
WRITE = READ | {"write"}
DRAFT = consultation.Advice(candidate="过渡")
NOTE = consultation.Advice(suggestion="核实日期")


def collaborate(receive, *, request=REQUEST, stop=False, writable=True, source="段一",
                root_limits=None):
    ctx = replace(material("甲", "op1"), supports_tools=True)
    host = host_for(ctx)
    obj, = request.scope
    second = replace(CHECK, object_ref=obj)
    submission = replace(host.submissions["request1"], steps=(EDIT, second))
    edit = carriers.Specialist("编辑", source, (source,), REQUEST.tools, WRITE if writable else READ,
                               "candidate", receive, limits=root_limits or {})
    check = carriers.Specialist("校对", "日期", ("日期行",), request.tools, request.actions,
                                "suggestion", receive, parent=EDIT, limits=request.limits)

    def refresh(step):
        facts = replace(host.eligibility, edit=writable, scope=frozenset({step.object_ref}),
                        stopped_turn="turn1" if stop and step == second else None)
        return carriers.Facts(facts, host.basis)

    def edit_text(state, runtime: Runtime):
        return {"draft": runtime.context.perform(EDIT)}

    def verify(state, runtime: Runtime):
        if state["draft"]:
            runtime.context.perform(second)
        return state

    graph = StateGraph(dict)
    graph.add_node("edit", edit_text)
    graph.add_node("verify", verify)
    graph.add_edge(START, "edit")
    graph.add_edge("edit", "verify")
    graph.add_edge("verify", END)
    flow = assemble("script.check", ctx.goal, graph, prepare=lambda _: {},
                    feedback=lambda _: ae.ExecutionFeedback(ctx.scope))
    bound = replace(host, submissions={"request1": submission}, authorized=frozenset({EDIT, second}),
                    actions={EDIT: edit, second: check}, refresh=refresh)
    return carriers.execute(flow, ctx, ae.ExecutionPolicy(3, 1, 0), bound, request_id="request1")


def test_declared_pair_receives_only_step_briefs():
    received = []

    def receive(brief):
        received.append(brief)
        return DRAFT if brief.output == "candidate" else NOTE

    result = collaborate(receive)
    assert [vars(item) for item in received] == [
        dict(goal="段一", materials=("段一",), tools={"查词"}, actions=WRITE, output="candidate"),
        dict(goal="日期", materials=("日期行",), tools={"查词"}, actions=READ, output="suggestion")]
    assert result.advice == ((EDIT, DRAFT), (CHECK, NOTE))
    assert result.operation.total.settled == {"requests": 1}
    assert not result.receipts


def test_declared_output_excludes_other_advice():
    received = []

    def receive(brief):
        received.append(brief)
        return replace(DRAFT, suggestion="额外内容")

    result = collaborate(receive)
    assert result.decision.reason == "invalid_advice"
    assert len(received) == 1 and not result.advice


def test_ordinary_input_cannot_claim_declared_pair():
    received = []

    class Claimed(consultation.Request):
        workflow = True
        parent = EDIT
        specialist = "校对"

    claimed = Claimed(**vars(REQUEST))
    result = run(received, claimed, consultation.Forward("校对"))
    assert result.decision.reason == "自主委派最多一层"
    assert len(received) == 1 and not result.advice
    alias = replace(claimed, tools=frozenset({"校对别名"}))
    result = run(received, alias)
    assert result.decision.reason == "不可扩大范围或工具权限"
    assert len(received) == 1


@pytest.mark.parametrize("change,reason", [
    ({"request": replace(REQUEST, limits={"requests": 4})}, "不可扩大委派额度"),
    ({"request": replace(REQUEST, tools=frozenset({"别名"}))}, "不可扩大范围或工具权限"),
    ({"stop": True}, "reply_stopped"),
    ({"writable": False, "request": replace(REQUEST, actions=WRITE)}, "edit_denied"),
])
def test_declared_pair_respects_original_constraints(change, reason):
    received = []

    def receive(brief):
        received.append(brief)
        return DRAFT

    result = collaborate(receive, **change)
    assert result.decision.reason == reason
    assert len(received) == 1 and not result.receipts


@pytest.mark.parametrize("kind", ["write", "start_task"])
def test_specialist_cannot_return_to_active_workflow(kind):
    effects, attempts = [], []
    flow, ctx, host = review(effects)
    step, = host.authorized
    target = replace(host, actions={step: replace(host.actions[step], kind=kind)})
    entry = carriers.RestrictedEntry(flow, ctx, POLICY, target, "request1", visible=True)

    def receive(brief):
        if brief.output == "candidate":
            return DRAFT
        attempts.append(entry.call({"action": "submit"}))
        return NOTE

    assert collaborate(receive).advice == ((EDIT, DRAFT), (CHECK, NOTE))
    denied, = attempts
    assert denied.decision.reason == "recursive_workflow"
    assert denied.submission is denied.operation is None
    assert not effects and not denied.receipts


def test_specialist_reuse_is_scoped_to_current_run():
    received = []

    def receive(brief):
        received.append((brief.materials, brief.actions, carriers.current_origin().path))
        return DRAFT if brief.output == "candidate" else NOTE

    for source, writable in [("甲稿", True), ("乙稿", False)]:
        result = collaborate(receive, source=source, writable=writable)
        assert result.advice == ((EDIT, DRAFT), (CHECK, NOTE))
        assert carriers.current_origin() is None
    assert received == [
        (("甲稿",), WRITE, ("script.check",)), (("日期行",), READ, ("script.check",)),
        (("乙稿",), READ, ("script.check",)), (("日期行",), READ, ("script.check",))]


def test_first_specialist_cannot_replace_admitted_policy():
    received = []
    result = collaborate(received.append, root_limits={"requests": 4})
    assert result.decision.reason == "invalid_specialist"
    assert not received


def test_outside_scope_rejected_before_pair_starts():
    received = []
    result = collaborate(received.append, request=replace(REQUEST, scope=frozenset({"乙"})))
    assert result.decision.reason == "submission_mismatch"
    assert not received and not result.submission and not result.receipts
