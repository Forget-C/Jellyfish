"""V1-01 仅使用业务可见的受理与核验结果。"""

from dataclasses import replace

import pytest

from app import agent_execution as ae
from app.core.identity import Principal


SELECTION = frozenset({"paragraph-2"})
DIRECT = ae.ExecutionContext(
    principal=Principal(
        user={"user_id": "writer", "display_name": "创作者"},
        membership={"tenant_id": "studio", "is_tenant_admin": False},
    ),
    carrier="request",
    carrier_id="request-4",
    operation_id="operation-3",
    goal="精简",
    scope=SELECTION,
    basis="revision-9",
    authorized_scope=SELECTION,
)


def test_one_shot_finishes_only_the_authorized_selection():
    policy = ae.ExecutionPolicy(requests=1, tools=0, corrections=0)
    accepted = ae.admit(DIRECT, policy)
    assert (accepted.action, accepted.reason, accepted.scope) == ("request", "admitted", SELECTION)
    assert accepted.policy == policy

    feedback = ae.ExecutionFeedback(verified=SELECTION)
    done = ae.verify(accepted, feedback)
    assert (done.action, done.reason) == ("finish", "goal_met")
    assert done.outcome.goal_met
    assert done.outcome.completed == SELECTION
    assert done == ae.verify(ae.admit(DIRECT, policy), feedback)


def test_partial_task_retains_unverified_scope_and_dependency():
    scope = SELECTION | {"paragraph-3"}
    task = replace(DIRECT, carrier="task", carrier_id="t1", scope=scope, authorized_scope=scope)
    accepted = ae.admit(task, ae.ExecutionPolicy(3, 1, 0))
    result = ae.verify(accepted, ae.ExecutionFeedback(
        verified=SELECTION, dependencies=frozenset({"review-3"}),
    ))
    assert result.context == task
    assert result.scope == {"paragraph-3"}
    assert result.reason == "unresolved"
    assert not result.outcome.goal_met
    assert result.outcome.completed == SELECTION
    assert result.outcome.dependencies == {"review-3"}


DEFAULTS = ae.ExecutionPolicy(4, 2, 1)


def test_explicit_inheritance_fixes_only_declared_differences():
    assert ae.admit(DIRECT, DEFAULTS).policy == DEFAULTS
    changed = ae.admit(DIRECT, DEFAULTS.inherit(requests=2))
    assert changed.policy == ae.ExecutionPolicy(2, 2, 1)
    assert DEFAULTS.requests == 4


@pytest.mark.parametrize(("policy", "reason"), [
    (None, "missing_policy"),
    (DEFAULTS.inherit(requests=0), "invalid_policy"),
    (DEFAULTS.inherit(corrections=-1), "invalid_policy"),
    (DEFAULTS.inherit(tools=True), "invalid_policy"),
])
def test_invalid_policy_never_grants_a_request(policy, reason):
    denied = ae.admit(DIRECT, policy)
    assert (denied.action, denied.reason) == ("reject", reason)
    assert ae.verify(denied, ae.ExecutionFeedback(SELECTION)) == denied


@pytest.mark.parametrize("change", [
    {"principal": None}, {"carrier": "unknown"}, {"carrier_id": ""},
    {"operation_id": " "}, {"goal": ""}, {"basis": None}, {"scope": frozenset()},
])
def test_missing_context(change):
    denied = ae.admit(replace(DIRECT, **change), DEFAULTS)
    assert (denied.action, denied.reason) == ("reject", "invalid_context")


def test_scope_is_checked_at_admission_and_verification():
    denied = ae.admit(replace(DIRECT, authorized_scope=frozenset()), DEFAULTS)
    assert (denied.action, denied.reason) == ("reject", "unauthorized_scope")
    result = ae.verify(ae.admit(DIRECT, DEFAULTS), ae.ExecutionFeedback(SELECTION | {"chapter"}))
    assert (result.action, result.reason, result.outcome) == ("reject", "unauthorized_scope", None)


def test_required_autonomous_tools_must_be_supported():
    policy = DEFAULTS.inherit(requires_tools=True)
    denied = ae.admit(DIRECT, policy)
    assert (denied.action, denied.reason) == ("reject", "tools_unsupported")
    capable = replace(DIRECT, supports_tools=True)
    assert ae.admit(capable, policy).action == "request"
    assert ae.admit(capable, policy.inherit(tools=0)).reason == "invalid_policy"


def test_declared_long_text_policy_only_applies_at_admission():
    policy = ae.ExecutionPolicy(2, 0, 0)
    plan = {name: ae.NecessaryStep({"requests": 1}) for name in ("a", "b", "cross")}
    layer = ae.BudgetLayer({"requests": 10})
    budget = ae.ExecutionBudget({"task": layer, "operation": layer})
    rejected = ae.admit(DIRECT, policy, budget=budget, plan=plan)
    assert rejected.action == "reject"
    assert rejected.capacity.checks["task", "requests"].gap == 1
    accepted = ae.admit(DIRECT, policy.inherit(requests=3), budget=budget, plan=plan)
    assert accepted.action == "request"
    running = accepted.capacity.budget
    for state in (running, replace(running, model={"requests": 20})):
        expanded = ae.plan_budget(state, plan | {"delegated": plan["a"]})
        assert expanded.reason == "exhausted"
        assert expanded.checks["task", "requests"].limit == 3
        assert ae.reserve_budget(expanded.budget, {}).reason == "exhausted"
