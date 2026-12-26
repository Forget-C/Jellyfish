"""V1-15 有限追加后继续沿用可信操作累计。"""

from dataclasses import replace

import pytest

from app import agent_execution as ae
from app.core.identity import Principal


SCOPE = frozenset({"chapter"})
TASK = ae.ExecutionContext(
    Principal(user=dict(user_id="u", display_name="作者"),
              membership=dict(tenant_id="t", is_tenant_admin=False)),
    "task", "one", "op", "精简", SCOPE, "v1", SCOPE, claim_id="main",
)
NEED = {"requests": 2, "tools": 1}


def start(cap=12):
    layer = ae.BudgetLayer({"requests": 8, "tools": 1}, settled={"requests": 8, "tools": 1},
                           hard={"requests": 11}, extendable=frozenset({"requests"}))
    budget = ae.ExecutionBudget({"task": layer, "operation": layer})
    work = ae.admit(TASK, ae.ExecutionPolicy(cap, 2, 0), budget=budget)
    return ae.Operation(ae.operation_key(TASK, "改写"), "op", layer), work


def approval():
    return ae.BudgetApproval("id", "op", ("task", "one"), "requests", 2,
                             verified=True, approved=True, current=True)


def test_partial_extension_rechecks_every_gap():
    result = ae.extend_budget(*start(), approval(), NEED)
    task = result.capacity.checks["task", "requests"]
    assert (task.limit, task.settled, task.remaining) == (10, 8, 2)
    layer = result.capacity.budget.layers["task"]
    assert layer.limits["requests"] == 8 and layer.increments == {"requests": 2}
    assert result.capacity.reason == "exhausted"
    assert result.capacity.checks["operation", "requests"].gap == 2
    other = replace(approval(), approval_id="other", carrier=None)
    both = ae.extend_budget(result.operation, result.work, other, NEED)
    assert both.capacity.checks["operation", "requests"].remaining == 2
    assert {key for key, check in both.capacity.checks.items() if check.gap} == {
        ("operation", "tools"), ("task", "tools"),
    }


@pytest.mark.parametrize(("change", "reason"), [
    ({}, "replayed"), ({"amount": 1}, "conflict"), ({"carrier": None}, "conflict"),
    ({"resource": "tools"}, "conflict"),
])
def test_approval_identity_spans_both_layers(change, reason):
    first = ae.extend_budget(*start(), approval(), NEED)
    again = ae.extend_budget(first.operation, first.work, replace(approval(), **change), NEED)
    assert again.reason == reason
    assert again.operation == first.operation
    assert again.capacity == first.capacity


@pytest.mark.parametrize("change", [
    {"operation_id": "other"}, {"carrier": ("turn", "one")}, {"carrier": ("task", "two")},
    {"approval_id": " "}, {"verified": 1}, {"current": False}, {"approved": False},
    {"resource": "tools"}, {"resource": "model"}, {"amount": 0}, {"amount": -1},
    {"amount": True}, {"amount": 1.5}, {"amount": 4}, {"amount": 4, "carrier": None},
])
def test_invalid_grants_do_not_change_either_layer(change):
    operation, work = start()
    result = ae.extend_budget(operation, work, replace(approval(), **change), NEED)
    assert result.operation == operation
    assert result.reason != "extended"
    assert result.capacity.checks["task", "requests"].gap == 2


def test_fixed_task_policy_bounds_the_sum_of_grants():
    first = ae.extend_budget(*start(cap=10), approval(), NEED)
    assert first.reason == "extended"
    more = replace(approval(), amount=1, approval_id="more")
    rejected = ae.extend_budget(first.operation, first.work, more, NEED)
    assert rejected.reason == "hard_limit"
    assert rejected.operation == first.operation


def test_funded_retry_still_has_duplicate_risk_and_terminal_stays_closed():
    operation, work = start()
    need = {"requests": 1}
    first = ae.extend_budget(operation, work, approval(), need)
    other = replace(approval(), approval_id="total", carrier=None)
    funded = ae.extend_budget(first.operation, work, other, need)
    old = ae.CallRef("old", "main", "model", SCOPE)
    facts = ae.Eligibility(principal=TASK.principal, operation_id="op", scope=SCOPE,
                           access=True, approved=True, current_claim="main")
    assignment = ae.Assignment.main(work, "main", frozenset())
    reserved = funded.operation.record(work, old, "reserve", eligibility=facts, assignment=assignment)
    assert reserved.reason == "reserved"
    unknown = reserved.operation.record(work, old, "unknown")
    extra = replace(approval(), approval_id="more", amount=1)
    updated = ae.extend_budget(unknown.operation, work, extra, need)
    assert updated.capacity.reason == "allow"
    for scope, remaining in (("task", 2), ("operation", 1)):
        check = updated.capacity.checks[scope, "requests"]
        assert (check.settled, check.reserved, check.remaining) == (8, 1, remaining)
    retry = ae.CallRef("again", "main", "model", SCOPE)
    blocked = updated.operation.record(work, retry, "reserve", eligibility=facts, assignment=assignment)
    assert blocked.reason == "duplicate_risk"
    ended = ae.verify(work, ae.ExecutionFeedback(SCOPE))
    final = ae.extend_budget(updated.operation, ended, replace(extra, approval_id="last", carrier=None), need)
    assert final.reason == "extended"
    assert final.work == ended and final.work.action == "finish"


def test_readmission_with_prior_grant_preserves_fixed_policy():
    funded = ae.extend_budget(*start(), approval(), NEED)
    accepted = ae.admit(TASK, ae.ExecutionPolicy(8, 2, 0), budget=funded.capacity.budget)
    capacity = ae.check_budget(accepted.capacity.budget, {"requests": 1})
    assert capacity.checks["task", "requests"].limit == 8


def test_task_approval_cannot_be_replayed_against_a_sibling():
    first = ae.extend_budget(*start(), approval(), NEED)
    sibling = replace(first.work, context=replace(TASK, carrier_id="two"))
    result = ae.extend_budget(first.operation, sibling, approval(), NEED)
    assert result.reason == "wrong_scope"
    assert result.operation == first.operation
    assert result.capacity.checks["task", "requests"].gap == 2


@pytest.mark.parametrize(("condition", "reason"), [
    ("stalled", "no_progress"), ("no_action", "unresolved"),
    ("waiting", "human_required"), ("review", "protected"), ("ready", "reserved"),
])
def test_funded_chapter_rechecks_next_action(condition, reason):
    problem = ae.Problem("精简", "chapter", "[0,8)", "coverage", "v1")
    scan = (ae.Query(problem),)
    exploration = ae.Exploration()
    if condition == "stalled":
        exploration = exploration.observe("scan", scan).observe("scan", scan)
    question = ae.HumanQuestion(problem, "confirm", True) if condition == "waiting" else None
    need = {"requests": 1}
    first = ae.extend_budget(*start(), approval(), need)
    grant = replace(approval(), approval_id="total", carrier=None)
    funded = ae.extend_budget(first.operation, first.work, grant, need)
    ledger = funded.operation.ledger(funded.work)
    if condition == "review":
        plan = {"review": ae.NecessaryStep({"requests": 2}, kind="review")}
        ledger = replace(ledger, budget=ae.plan_budget(ledger.budget, plan).budget)
    rules = ae.ExecutionRules(funded.work, ledger, exploration=exploration)
    current = ae.Eligibility(principal=TASK.principal, operation_id="op", scope=SCOPE,
                             access=True, approved=True, current_claim="main")
    basis = ae.BasisCheck(version_current=True, references_current=True, model=ae.ModelCheck("m", "m", True))
    work = None if condition == "no_action" else ae.WorkRequest(ae.CallRef("next", "main", "model", SCOPE))
    feedback = ae.ExecutionFeedback(frozenset(), findings=(ae.Finding(problem, "diagnosis"),))
    result = rules.decide(current, basis, feedback, work=work,
                          problem=problem, question=question)
    assert result.decision.reason == reason
    if condition != "ready":
        assert result.ledger == ledger
