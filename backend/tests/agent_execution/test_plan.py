"""必要工作与普通探索共享同一预算。"""

from dataclasses import replace

import pytest

from app import agent_execution as ae


def initial(resource="requests"):
    layer = ae.BudgetLayer({resource: 8}, {resource: 4}, {resource: 1})
    return ae.ExecutionBudget({"task": layer, "operation": layer})


@pytest.mark.parametrize("resource", ["requests", "tools", "seconds", "input", "output"])
def test_review_converts_or_releases_only_its_plan(resource):
    need = {resource: 1}
    budget = ae.plan_budget(initial(resource), {"review": ae.NecessaryStep(need, "review")}).budget
    check = ae.check_budget(budget, {resource: 2})
    assert check.reason == "allow"
    assert check.checks["task", resource].remaining == 2
    assert ae.reserve_budget(budget, {resource: 4}).reason == "protected"
    started = ae.reserve_budget(budget, need, step="review")
    assert started.reason == "allow"
    assert not started.budget.plan
    released = ae.plan_budget(budget, {}).budget
    for state, reserved, remaining in [(started.budget, 2, 2), (released, 1, 3)]:
        view = ae.check_budget(state, need)
        for scope in ("task", "operation"):
            item = view.checks[scope, resource]
            assert (item.reserved, item.remaining) == (reserved, remaining)


def test_prioritize_received_and_candidate_work_including_real_prerequisites():
    need = {"requests": 1}
    plan = {
        "other": ae.NecessaryStep(need, "independent"),
        "query": ae.NecessaryStep(need),
        "review": ae.NecessaryStep(need, "review", frozenset({"query"})),
        "check": ae.NecessaryStep(need, "safety"),
    }
    layer = ae.BudgetLayer({"requests": 3})
    result = ae.plan_budget(ae.ExecutionBudget({"task": layer, "operation": layer}), plan)
    assert result.reason == "exhausted"
    assert ae.reserve_budget(result.budget, need, step="review").reason == "dependency"
    assert ae.reserve_budget(result.budget, need, step="other").reason == "protected"
    assert ae.reserve_budget(result.budget, need, step="check").reason == "allow"
    query = ae.reserve_budget(result.budget, need, step="query")
    assert query.reason == "allow"
    assert ae.reserve_budget(query.budget, need, step="review").reason == "dependency"
    updated = ae.plan_budget(query.budget, {
        "review": replace(plan["review"], dependencies=frozenset()), "check": plan["check"],
    })
    assert ae.reserve_budget(updated.budget, need, step="review").reason == "allow"


@pytest.mark.parametrize("bad", [
    ae.NecessaryStep({"requests": True}),
    ae.NecessaryStep({"requests": 1}, "extra"),
    ae.NecessaryStep({"requests": 1}, dependencies=frozenset({"review"})),
])
def test_invalid_plan_cannot_bypass_protection(bad):
    with pytest.raises(ValueError):
        ae.plan_budget(initial(), {"review": bad})


def test_only_a_matching_complete_request_converts_the_step():
    budget = ae.plan_budget(initial(), {"review": ae.NecessaryStep({"requests": 2})}).budget
    for step in ("review", "unknown"):
        with pytest.raises(ValueError):
            ae.reserve_budget(budget, {"requests": 1}, step=step)
    blocked = ae.reserve_budget(budget, {"requests": 5}, step="review")
    assert blocked.reason == "exhausted"
    assert blocked.budget == budget


def test_minimum_checks_model_per_step_and_blocks_unrelated_exploration():
    bounded = replace(initial("output"), model={"output": 1})
    step = ae.NecessaryStep({"output": 1})
    assert ae.plan_budget(bounded, {"a": step, "b": step}).reason == "allow"
    result = ae.plan_budget(bounded, {"review": ae.NecessaryStep({"output": 2})})
    assert result.reason == "exhausted"
    assert result.checks["model", "output"].gap == 1
    assert ae.reserve_budget(result.budget, {}).reason == "exhausted"
