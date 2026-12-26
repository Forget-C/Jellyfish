"""同一业务反馈经过计时、重评、预占和中断恢复。"""

from dataclasses import replace

import pytest

from app import agent_execution as ae
from app.core.identity import Principal


@pytest.mark.parametrize("carrier, claim", [("task", "batch"), ("turn", None), ("request", None)])
@pytest.mark.parametrize("elapsed, action, reason", [(29, "continue", "reserved"), (30, "stop", "exhausted")])
def test_active_time_controls_reassessment_and_unknown_recovery(carrier, claim, elapsed, action, reason):
    user = Principal(user=dict(user_id="u", display_name="作者"),
                     membership=dict(tenant_id="t", is_tenant_admin=False))
    scope = frozenset({"opening"})
    context = ae.ExecutionContext(user, carrier, "host", "op", "cover", scope, "v1", scope, claim_id=claim)
    current = ae.Eligibility(principal=user, operation_id="op", scope=scope, access=True,
                             approved=True, current_claim=claim)
    basis = ae.BasisCheck(version_current=True, references_current=True, model=ae.ModelCheck("m", "m", True))
    layers = {"task": ae.BudgetLayer({"seconds": 30, "requests": 2}),
              "operation": ae.BudgetLayer({"seconds": 60, "requests": 3})}
    accepted = ae.admit(context, ae.ExecutionPolicy(2, 0, 0), budget=ae.ExecutionBudget(layers))
    op = ae.Operation(ae.operation_key(context, "review"), "op", layers["operation"])
    ledger = op.record_time(accepted, ae.Activity("model", 0, elapsed),
                            ae.Activity("human_wait", 30, 100)).ledger(accepted)
    plan = {"review": ae.NecessaryStep({"requests": 1}, kind="review")}
    ledger = replace(ledger, budget=ae.plan_budget(ledger.budget, plan).budget)
    problem = ae.Problem("cover", "opening", "1", "missing", "v1")
    scan = (ae.Query(problem),)
    history = ae.Exploration().observe("scan", scan).observe("scan", scan)
    rules = ae.ExecutionRules(accepted, ledger, history)
    feedback = ae.ExecutionFeedback(frozenset(), findings=(ae.Finding(problem, "diagnosis"),))
    ref = ae.CallRef("lookup", claim or "host", "model", scope)
    work = ae.WorkRequest(ref)
    assert rules.decide(current, basis, feedback, work=work, problem=problem).decision.reason == "no_progress"
    evidence = ae.Finding(problem, "counterevidence", "source")
    result = rules.decide(current, basis, feedback, work=work, problem=problem, evidence=evidence)
    assert (result.decision.action, result.decision.reason, result.decision.scope) == (action, reason, scope)
    if elapsed == 30:
        assert result.ledger == rules.ledger
        assert result.exploration.stop_reason(problem) == "no_progress"
        return
    rules = replace(rules, ledger=result.ledger, exploration=result.exploration)
    assert rules.check({"requests": 1}, step="review").reason == "allow"
    unknown = rules.receipt(ref, "unknown")
    point = ae.ExecutionCheckpoint(accepted, unknown.ledger, result.exploration)
    recovered = ae.resume(point, current, basis).decision
    assert (recovered.action, recovered.reason, recovered.scope) == ("hold", "unknown", scope)
    assert evidence in recovered.progress.facts
    for layer in unknown.ledger.budget.layers.values():
        assert layer.settled == {"seconds": 29}
        assert layer.reserved == {"requests": 1}
