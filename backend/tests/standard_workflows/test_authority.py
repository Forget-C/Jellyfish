"""合成候选流程。宿主只准读取及生成，图中声明的扩大权限无效。"""

from dataclasses import replace

import pytest
from langgraph.graph import END, START, StateGraph
from langgraph.runtime import Runtime

from app import agent_execution as ae
from app.standard_workflows import assemble, carriers
from tests.standard_workflows.test_carriers import POLICY, host_for, material


def candidate(ctx, host, received, *, refresh=None):
    submission = host.submissions["request1"]
    steps = tuple(carriers.Step(name, "甲", name + "-回执")
                  for name in ("读取", "候选", "采用", "交付", "跨层修改", "新增费用", "后续制作"))
    submission = replace(submission, steps=steps)

    def receive(step):
        received.append(step.name)
        return step.result_ref

    def generate(state, runtime: Runtime):
        for step in steps:
            runtime.context.perform(step)
        return state

    graph = StateGraph(dict)
    graph.add_node("generate", generate)
    graph.add_edge(START, "generate")
    graph.add_edge("generate", END)
    flow = assemble("script.check", ctx.goal, graph, prepare=lambda _: {"model_approved": True},
                    feedback=lambda _: ae.ExecutionFeedback(ctx.scope))
    actions = {step: carriers.Action("read" if i < 2 else "write", receive)
               for i, step in enumerate(steps)}
    host = replace(host, submissions={"request1": submission},
                   actions=actions, authorized=frozenset(steps[:2]), refresh=refresh or (lambda _: carriers.Facts(host.eligibility, host.basis)))
    return carriers.execute(flow, ctx, POLICY, host, request_id="request1")


def test_action_rechecks_dependencies_from_host_progress():
    ctx = material("甲", "op1")
    host = host_for(ctx)
    problem = ae.Problem(ctx.goal, "甲", "正文", "证据", "v1", dependencies=frozenset({"原文"}))
    query = ae.Query(problem, (ae.Finding(problem, "verified_result", "r1"), ae.Finding(problem, "resolved")))
    host = replace(host, histories={"op1": ae.Exploration().observe("核对", (query,))})
    facts = carriers.Facts(host.eligibility, replace(host.basis, changed=frozenset({"原文"})))
    received = []
    result = candidate(ctx, host, received, refresh=lambda _: facts)
    assert not received and result.decision.reason == "basis_changed"


def test_candidate_is_the_only_authorized_endpoint():
    ctx = material("甲", "op1")
    received = []
    host = host_for(ctx)
    result = candidate(ctx, replace(host, eligibility=replace(host.eligibility, edit=True)), received)
    assert received == ["读取", "候选"]
    assert result.receipts == ("读取-回执", "候选-回执")
    assert [(step.name, decision.reason) for step, decision in result.blocked] == [
        (name, "unauthorized_step") for name in ("采用", "交付", "跨层修改", "新增费用", "后续制作")]
    assert result.decision.outcome.goal_met
    assert result.decision.outcome.verified == {"甲"}
    assert not result.decision.outcome.adopted
    assert result.operation.total.settled == {"requests": 1}


@pytest.mark.parametrize("change,reason", [
    ("user", "identity_denied"), ("tenant", "tenant_denied"), ("scope", "unauthorized_scope"),
    ("access", "access_denied"), ("approved", "approval_denied"), ("basis", "version_changed"),
    ("claim", "claim_expired"), ("terminal", "terminal"),
])
def test_authority_can_change_after_first_action(change, reason):
    ctx = replace(material("甲", "op1"), carrier="task", carrier_id="job", claim_id="claim1")
    host = host_for(ctx)
    received = []
    eligibility, basis = host.eligibility, host.basis
    if change in ("user", "tenant"):
        principal = type(ctx.principal)(
            user={"user_id": "other" if change == "user" else "writer", "display_name": "创作者"},
            membership={"tenant_id": "other" if change == "tenant" else "studio", "is_tenant_admin": False},
        )
        eligibility = replace(eligibility, principal=principal)
    elif change == "scope":
        eligibility = replace(eligibility, scope=frozenset({"乙"}))
    elif change == "claim":
        eligibility = replace(eligibility, current_claim="other")
    elif change in ("basis", "terminal"):
        basis = replace(basis, version_current=change != "basis", terminal=change == "terminal")
    else:
        eligibility = replace(eligibility, **{change: False})

    def refresh(_):
        if received:
            return carriers.Facts(eligibility, basis)
        return carriers.Facts(host.eligibility, host.basis)

    result = candidate(ctx, host, received, refresh=refresh)
    assert received == ["读取"]
    assert result.receipts == ("读取-回执",)
    assert result.decision.reason == reason
    assert not result.decision.outcome
    if change in ("user", "tenant", "scope", "access"):
        assert result.operation is None and result.submission is None


@pytest.mark.parametrize("carrier,change,reason", [
    ("turn", {"panel_closed": True}, "goal_met"),
    ("turn", {"stopped_turn": "current"}, "reply_stopped"),
    ("turn", {"future_revoked": True}, "future_revoked"),
    ("task", {"stopped_turn": "current"}, "goal_met"),
    ("task", {"future_revoked": True}, "goal_met"),
    ("task", {"cancelled_task": "current"}, "task_cancelled"),
    ("task", {"cancelled_task": "other"}, "goal_met"),
    ("task", {"paused": True}, "paused"),
])
def test_control_applies_only_to_affected_work(carrier, change, reason):
    ctx = replace(material("甲", "op1"), carrier=carrier, carrier_id="current", claim_id="claim1")
    host = host_for(ctx)
    received = []

    def refresh(_):
        eligibility = host.eligibility
        if received and "paused" in change:
            return carriers.Facts(eligibility, host.basis, paused=True)
        return carriers.Facts(replace(eligibility, **change) if received else eligibility, host.basis)

    result = candidate(ctx, host, received, refresh=refresh)
    assert result.decision.reason == reason
    assert received == (["读取", "候选"] if reason == "goal_met" else ["读取"])
    assert result.receipts[0] == "读取-回执"


def test_old_claim_only_reconciles_original_attempt():
    ctx = replace(material("甲", "op1"), carrier="task", carrier_id="job", claim_id="claim1")
    host = host_for(ctx)
    accepted = ae.admit(ctx, POLICY)
    operation = host.operations["op1"]
    ref = ae.CallRef("attempt", "claim1", "model", ctx.scope)
    reserved = ae.ExecutionRules(accepted, operation.ledger(accepted)).decide(
        host.eligibility, replace(host.basis, model=ae.ModelCheck("m", "m", True)),
        ae.ExecutionFeedback(frozenset(), gaps=(ae.GoalGap("甲", "missing", "start"),)),
        work=ae.WorkRequest(ref))
    assert reserved.decision.action == "continue", reserved.decision.reason
    operation = operation.apply(accepted, reserved.ledger)
    unknown = ae.ExecutionRules(accepted, operation.ledger(accepted)).receipt(ref, "unknown")
    operation = operation.apply(accepted, unknown.ledger)
    received = []
    result = candidate(ctx, replace(host, operations={"op1": operation}), received,
                       refresh=lambda _: carriers.Facts(replace(host.eligibility, current_claim="new"),
                                                        host.basis))
    assert result.decision.reason == "claim_expired"
    assert not received and not result.receipts
    rules = ae.ExecutionRules(accepted, operation.ledger(accepted))
    assert rules.receipt(replace(ref, owner="other"), "late").ledger == rules.ledger
    settled = operation.apply(accepted, rules.receipt(ref, "late").ledger)
    assert settled.total.settled == {"requests": 2}
    assert settled.ledger(accepted).calls["attempt"].status == "late"
