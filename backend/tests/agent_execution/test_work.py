"""V1-05、V1-13 末次可交付工作与收尾。"""

from dataclasses import replace

import pytest

from app import agent_execution as ae
from app.core.identity import Principal


WRITER = Principal(
    user={"user_id": "writer", "display_name": "创作者"},
    membership={"tenant_id": "studio", "is_tenant_admin": False},
)
SCOPE = frozenset({"a"})
CONTEXT = ae.ExecutionContext(
    WRITER, "turn", "turn1", "op", "校对", SCOPE, "rev1", SCOPE, supports_tools=True,
)
CURRENT = ae.Eligibility(
    principal=WRITER, operation_id="op", scope=SCOPE, access=True, approved=True, edit=True,
)
MODEL = ae.CallRef("last", "turn1", "model")


def start(plan=None, tools=1):
    layer = ae.BudgetLayer({"requests": 1, "tools": tools})
    budget = ae.ExecutionBudget({"task": layer, "operation": layer})
    accepted = ae.admit(CONTEXT, ae.ExecutionPolicy(1, tools, 0), budget=budget, plan=plan)
    return accepted, ae.CallLedger(accepted.capacity.budget)


def test_last_request_protects_required_review():
    work = ae.WorkRequest(MODEL)
    allowed = ae.reserve_work(*start(), CURRENT, work)
    assert allowed.decision.action == "continue"
    assert allowed.ledger.calls["last"].reserved == {"requests": 1}
    accepted, ledger = start({"review": ae.NecessaryStep({"requests": 1}, "review")})
    blocked = ae.reserve_work(accepted, ledger, CURRENT, work)
    assert blocked.decision.reason == "protected"
    assert blocked.decision.capacity.checks["task", "requests"].gap == 1
    assert blocked.ledger == ledger
    review = ae.reserve_work(accepted, ledger, CURRENT, replace(work, step="review"))
    assert review.decision.action == "continue"
    assert not review.ledger.budget.plan


def received(tools=1):
    accepted, ledger = start(tools=tools)
    last = ae.reserve_work(accepted, ledger, CURRENT, ae.WorkRequest(MODEL))
    return accepted, ae.record_call(last.ledger, MODEL, "success").ledger


@pytest.mark.parametrize(("value", "facts", "tools", "reason"), [
    ("candidate", CURRENT, 1, "reserved"),
    ("effect", CURRENT, 1, "reserved"),
    ("evidence", CURRENT, 1, "reserved"),
    ("inference", CURRENT, 1, "no_followup"),
    ("effect", replace(CURRENT, edit=False), 1, "edit_denied"),
    ("candidate", replace(CURRENT, approved=False), 1, "approval_denied"),
    ("evidence", CURRENT, 0, "exhausted"),
    (None, CURRENT, 1, "unknown_tool_value"),
])
def test_tool_after_final_response(value, facts, tools, reason):
    accepted, ledger = received(tools)
    tool = ae.WorkRequest(ae.CallRef("tool", "turn1", "tool"), tool_value=value)
    result = ae.reserve_work(accepted, ledger, facts, tool)
    assert result.decision.reason == reason
    if reason == "reserved":
        assert result.decision.action == "continue"
        assert result.ledger.calls["tool"].reserved == {"tools": 1}
    else:
        assert result.decision.action == "stop"
        assert result.ledger == ledger


def test_verify_received_before_request_and_keep_safety_actions_at_zero():
    accepted, ledger = received()
    another = ae.WorkRequest(ae.CallRef("announce", "turn1", "model"))
    pending = ae.reserve_work(accepted, ledger, CURRENT, another, pending=MODEL)
    assert (pending.decision.action, pending.decision.reason) == ("verify", "received")
    assert pending.ledger == ledger
    assert pending.decision.outcome is None
    finished = ae.verify(accepted, ae.ExecutionFeedback(SCOPE))
    assert finished.outcome.goal_met
    assert ae.reserve_work(finished, ledger, CURRENT, another).decision == finished
    revoked = replace(CURRENT, access=False)
    for action in ("settle_usage", "verify_effect"):
        assert ae.check_eligibility(accepted, action, revoked).action == "reconcile"
    assert ae.reserve_work(accepted, ledger, revoked, another, pending=MODEL).decision.reason == "access_denied"
    unmatched = ae.reserve_work(accepted, ledger, CURRENT, another, pending=another.ref)
    assert unmatched.decision.reason == "unmatched"
    assert unmatched.ledger == ledger
