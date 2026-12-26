"""V1-16 按本次动作的当前资格核对受理结果。"""

from dataclasses import replace

import pytest

from app import agent_execution as ae
from app.core.identity import Principal


WRITER = Principal(
    user={"user_id": "writer", "display_name": "创作者"},
    membership={"tenant_id": "studio", "is_tenant_admin": True},
)
BOTH = frozenset({"a", "b"})
TASK = ae.ExecutionContext(
    WRITER, "task", "task1", "op", "校对", BOTH, "rev1", BOTH,
    claim_id="worker:1",
)
POLICY = ae.ExecutionPolicy(3, 0, 0)
CURRENT = ae.Eligibility(
    principal=WRITER, operation_id="op", scope=frozenset({"a"}),
    access=True, approved=True, edit=True, current_claim="worker:1",
)


@pytest.mark.parametrize("action", ["read", "dispatch", "write"])
def test_current_eligibility(action):
    work = ae.admit(TASK, POLICY)
    for facts, expected in [
        (CURRENT, ("continue", "eligible")),
        (replace(CURRENT, access=None), ("verify", "access_unavailable")),
        (replace(CURRENT, access=False), ("stop", "access_denied")),
        (replace(CURRENT, current_claim="worker:2"), ("stop", "claim_expired")),
    ]:
        result = ae.check_eligibility(work, action, facts)
        assert (result.action, result.reason) == expected
        assert result.scope == {"a"}


@pytest.mark.parametrize(("change", "reason"), [
    ({"principal": None}, "identity_unavailable"),
    ({"principal": WRITER.model_copy(update={
        "user": WRITER.user.model_copy(update={"user_id": "other"}),
    })}, "identity_denied"),
    ({"principal": WRITER.model_copy(update={
        "membership": WRITER.membership.model_copy(update={"tenant_id": "other"}),
    })}, "tenant_denied"),
    ({"operation_id": "other"}, "operation_mismatch"),
    ({"scope": frozenset({"c"})}, "unauthorized_scope"),
    ({"scope": frozenset()}, "unauthorized_scope"),
    ({"approved": False}, "approval_denied"),
    ({"approved": None}, "approval_unavailable"),
    ({"edit": False}, "edit_denied"),
    ({"edit": None}, "edit_unavailable"),
    ({"current_claim": None}, "claim_unavailable"),
    ({"access": None, "approved": False}, "approval_denied"),
    ({"approved": 1}, "approval_denied"),
])
def test_write_requires_independent_checks(change, reason):
    work = ae.admit(TASK, POLICY)
    facts = replace(CURRENT, **change)
    result = ae.check_eligibility(work, "write", facts)
    assert result.reason == reason
    assert result.action == ("verify" if reason.endswith("unavailable") else "stop")
    if "edit" in change:
        assert ae.check_eligibility(work, "read", facts).action == "continue"


def test_no_claim_or_invalid_action_cannot_grant_access():
    task = ae.admit(replace(TASK, claim_id=None), POLICY)
    facts = replace(CURRENT, current_claim=None)
    assert ae.check_eligibility(task, "dispatch", facts).action == "stop"
    assert ae.check_eligibility(ae.admit(TASK, POLICY), "other", CURRENT).action == "reject"
    rejected = ae.admit(TASK, None)
    assert ae.check_eligibility(rejected, "write", CURRENT) == rejected


def test_stop_intents_only_affect_their_target():
    task = ae.admit(TASK, POLICY)
    turn = ae.admit(replace(TASK, carrier="turn", carrier_id="turn1", claim_id=None), POLICY)
    direct = replace(CURRENT, current_claim=None, panel_closed=True)
    assert ae.check_eligibility(turn, "dispatch", direct).action == "continue"
    stopped = replace(direct, stopped_turn="turn1")
    assert ae.check_eligibility(turn, "dispatch", stopped).reason == "reply_stopped"
    assert ae.check_eligibility(turn, "read", replace(stopped, stopped_turn="turn2")).action == "continue"
    future = replace(direct, future_revoked=True)
    assert ae.check_eligibility(turn, "dispatch", future).reason == "future_revoked"
    # 已独立受理任务不消耗未用的后续许可，另行提交新任务仍需后续许可。
    active = replace(CURRENT, stopped_turn="turn1", future_revoked=True, cancelled_task="task2")
    assert ae.check_eligibility(task, "write", active).action == "continue"
    assert ae.check_eligibility(task, "start_task", active).reason == "future_revoked"
    cancelled = replace(active, cancelled_task="task1")
    for action in ("read", "write", "dispatch"):
        assert ae.check_eligibility(task, action, cancelled).reason == "task_cancelled"


def test_revocation_is_local_and_prior_decisions_are_not_grants():
    task = ae.admit(TASK, POLICY)
    revoked = replace(CURRENT, approved=False)
    assert ae.check_eligibility(task, "write", revoked).reason == "approval_denied"
    other = replace(CURRENT, scope=frozenset({"b"}))
    allowed = ae.check_eligibility(task, "write", other)
    assert allowed.action == "continue"
    assert allowed.scope == {"b"}
    assert ae.check_eligibility(allowed, "write", revoked).action == "reject"


@pytest.mark.parametrize("facts", [
    replace(CURRENT, approved=False),
    replace(CURRENT, cancelled_task="task1"),
    replace(CURRENT, current_claim="worker:2"),
])
def test_only_reconcile_existing_records_after_stop(facts):
    task = ae.admit(TASK, POLICY)
    for action in ("settle_usage", "verify_effect"):
        result = ae.check_eligibility(task, action, facts)
        assert (result.action, result.reason, result.scope) == ("reconcile", action, {"a"})
        assert ae.check_eligibility(result, "write", CURRENT).action == "reject"
    assert ae.check_eligibility(task, "write", facts).action == "stop"
