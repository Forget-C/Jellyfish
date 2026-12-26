"""双层六资源申请的公开行为。"""

import pytest

from app.agent_execution import BudgetLayer, ExecutionBudget, check_budget, reserve_budget


@pytest.mark.parametrize("scope", ["task", "operation"])
@pytest.mark.parametrize("resource", ["requests", "tools", "corrections", "seconds", "input", "output"])
@pytest.mark.parametrize("limit, remaining, reason, gap", [
    (5, 2, "allow", 0), (4, 1, "verify", 1), (3, 0, "exhausted", 1),
])
def test_capacity(scope, resource, limit, remaining, reason, gap):
    limits = dict.fromkeys(("requests", "tools", "corrections", "seconds", "input", "output"), 100)
    layers = {
        name: BudgetLayer(limits | {resource: limit if name == scope else 100}, {resource: 2}, {resource: 1})
        for name in ("task", "operation")
    }
    budget = ExecutionBudget(layers)
    result = reserve_budget(budget, {resource: 2})
    assert result.reason == reason
    check = result.checks[scope, resource]
    assert (check.limit, check.settled, check.reserved, check.remaining) == (limit, 2, 1, remaining)
    assert (check.reason, check.gap) == (reason, gap)
    other = "operation" if scope == "task" else "task"
    assert result.checks[other, resource].remaining == 97
    for layer in result.budget.layers.values():
        assert layer.reserved == {resource: 3 if reason == "allow" else 1}


def test_all_constraints_are_checked_before_any_reservation():
    budget = ExecutionBudget({
        "task": BudgetLayer({"requests": 5, "output": 100}, hard={"requests": 1}),
        "operation": BudgetLayer({"requests": 50, "output": 200}),
        "step": BudgetLayer({"output": 6}, settled={"output": 4}),
    }, model={"output": 3})
    result = reserve_budget(budget, {"requests": 2, "output": 4})
    assert result.reason == "exhausted"
    assert result.checks["task", "requests"].limit == 1
    assert result.checks["step", "output"].gap == 2
    assert result.checks["model", "output"].gap == 1
    assert all(not layer.reserved for layer in result.budget.layers.values())


def test_read_does_not_reserve_and_model_limit_applies_per_call():
    budget = ExecutionBudget({
        "task": BudgetLayer({"output": 2}), "operation": BudgetLayer({"output": 4}),
    }, model={"output": 1})
    need = {"output": 1}
    view = check_budget(budget, need)
    assert view.budget.layers["task"].reserved == {}
    first = reserve_budget(view.budget, need)
    last = reserve_budget(first.budget, need)
    assert first.reason == last.reason == "allow"
    assert last.budget.layers["task"].reserved == {"output": 2}
    blocked = reserve_budget(last.budget, need)
    assert blocked.reason == "verify"
    assert blocked.budget.layers["operation"].reserved == {"output": 2}


@pytest.mark.parametrize("need", [{"tools": True}, {"tools": -1}, {"typo": 1}, {"requests": 1}])
def test_invalid_or_unbounded_demands_cannot_be_reserved(need):
    layer = BudgetLayer({"tools": 1})
    with pytest.raises(ValueError):
        reserve_budget(ExecutionBudget({"task": layer, "operation": layer}), need)


@pytest.mark.parametrize("layers", [
    {"task": BudgetLayer({"tools": 1})},
    {"task": BudgetLayer({"tools": False}), "operation": BudgetLayer({"tools": 1})},
    {"task": BudgetLayer({"tools": 1}, reserved={"tools": -1}), "operation": BudgetLayer({"tools": 1})},
])
def test_invalid_accounting_facts_cannot_create_capacity(layers):
    with pytest.raises(ValueError):
        check_budget(ExecutionBudget(layers), {"tools": 1})
