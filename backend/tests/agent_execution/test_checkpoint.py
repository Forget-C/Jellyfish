"""V1-07、14、18 从同一受理和可信进展恢复。"""

from dataclasses import replace

import pytest

from app import agent_execution as ae
from app.core.identity import Principal


WRITER = Principal(
    user={"user_id": "writer", "display_name": "创作者"},
    membership={"tenant_id": "studio", "is_tenant_admin": False},
)
BOTH = frozenset({"甲", "乙"})
A = frozenset({"甲"})
CONTEXT = ae.ExecutionContext(
    WRITER, "turn", "turn1", "op", "校对", BOTH, "v1", BOTH, supports_tools=True,
)
CURRENT = ae.Eligibility(
    principal=WRITER, operation_id="op", scope=BOTH, approved=True, access=True,
)
BASIS = ae.BasisCheck(version_current=True, references_current=True)
ISSUE = ae.Problem("校对", "甲", "1", "身份", "v1")
SOURCE = ae.Finding(ISSUE, "obtained", "段1")


def start(**kwargs):
    layer = ae.BudgetLayer({"requests": 2, "tools": 2, "corrections": 1})
    budget = ae.ExecutionBudget({"task": layer, "operation": layer})
    accepted = ae.admit(CONTEXT, ae.ExecutionPolicy(2, 2, 1), budget=budget)
    return ae.ExecutionCheckpoint(accepted, ae.CallLedger(accepted.capacity.budget), **kwargs)


def test_resume_delivers_missing_evidence_only_after_recheck():
    history = ae.Exploration().observe("定位", (ae.Query(ISSUE, (SOURCE,)),))
    point = start(exploration=history, completed=BOTH - A)
    decision = ae.resume(point, CURRENT, BASIS).decision
    assert (decision.action, decision.reason, decision.scope) == ("continue", "awaiting_delivery", A)
    assert decision.progress.awaiting_delivery == {SOURCE}
    denied = ae.resume(point, replace(CURRENT, approved=False), BASIS).decision
    assert (denied.action, denied.reason) == ("stop", "approval_denied")
    stale = ae.resume(point, CURRENT, replace(BASIS, changed=A)).decision
    assert stale.reason == "basis_changed" and not stale.progress.awaiting_delivery
    assert ae.resume(point, CURRENT, replace(BASIS, terminal=True)).decision.reason == "terminal"


@pytest.mark.parametrize("status,action", [
    ("saved", "verify_response"), ("unknown", "hold"), ("sent", "hold"), ("partial", "hold"),
])
def test_recover_original_call_without_resending(status, action):
    point = start()
    ref = ae.CallRef("request", "turn1", "model", A)
    reserved = ae.reserve_work(point.accepted, point.ledger, CURRENT, ae.WorkRequest(ref))
    ledger = ae.record_call(reserved.ledger, ref, status).ledger
    pending = frozenset({ref}) if status == "saved" else frozenset()
    point = replace(point, ledger=ledger, pending_responses=pending)
    decision = ae.resume(point, CURRENT, BASIS).decision
    assert (decision.action, decision.reason, decision.scope) == (action, status, A)
    assert ae.resume(point, replace(CURRENT, access=None), BASIS).decision.reason == "access_unavailable"
    other = ae.resume(point, replace(CURRENT, scope=BOTH - A), BASIS).decision
    assert (other.action, other.scope) == ("continue", BOTH - A)
    assert point.ledger.budget.layers["task"].reserved["requests"] == int(status == "unknown")


def test_missing_effect_receipt_requires_matching_business_record():
    point = start(pending_effects=A)
    receipt = ae.AdoptionReceipt("op", "turn", "turn1", "甲", "v1", "v2", "receipt")
    for incoming in (None, replace(receipt, operation_id="other")):
        review = ae.resume(point, CURRENT, replace(BASIS, revision="v2", receipt=incoming))
        assert not review.adopted
        assert (review.decision.action, review.decision.reason) == ("reconcile", "verify_effect")
        assert review.decision.scope == A
    confirmed = ae.resume(point, CURRENT, replace(BASIS, revision="v2", changed=A, receipt=receipt))
    assert confirmed.adopted == receipt
    assert (confirmed.decision.action, confirmed.decision.scope) == ("continue", BOTH - A)


def test_recovery_keeps_answer_and_open_round_without_new_gains_or_cost():
    point = start(completed=BOTH - A)
    diagnosis = ae.Correction("错交", "semantic", frozenset({ISSUE}))
    tool = ae.CallRef("search", "turn1", "tool", A)
    query = ae.WorkRequest(tool, correction=diagnosis, tool_value="evidence")
    reserved = ae.reserve_work(point.accepted, point.ledger, CURRENT, query)
    ledger = ae.record_call(reserved.ledger, tool, "executed").ledger
    history = ae.Exploration().observe("定位", (ae.Query(ISSUE, (SOURCE,)),))
    question = ae.HumanQuestion(ISSUE, "确认身份", True)
    answer = ae.HumanAnswer(ISSUE, "answer", "角色一")
    answered = ae.check_human(
        replace(point.accepted, progress=history.progress), CURRENT, BASIS, question, answer,
    ).decision
    point = replace(point, ledger=ledger, exploration=replace(history, progress=answered.progress))
    recovered = ae.resume(point, CURRENT, BASIS).decision
    assert not recovered.progress.gains
    assert (recovered.scope, recovered.action) == (A, "continue")
    reread = ae.Query(ISSUE, (replace(SOURCE, kind="reread"),))
    restored = point.exploration.observe("定位", (reread,))
    assert not restored.progress.gains and restored.misses == point.exploration.misses
    work = replace(point.accepted, progress=restored.progress)
    checked = ae.check_human(work, CURRENT, BASIS, question)
    assert checked.answer == answer and not checked.applied and checked.decision.action == "continue"
    reused = ae.record_call(point.ledger, tool, "executed")
    assert reused.reason == "duplicate"
    followup = ae.WorkRequest(ae.CallRef("edit", "turn1", "model", A), correction=diagnosis)
    continuous = ae.reserve_work(replace(point.accepted, progress=answered.progress), ledger,
                                 replace(CURRENT, scope=A), followup)
    after = ae.reserve_work(work, reused.ledger, replace(CURRENT, scope=A), followup)
    assert after.decision.action == continuous.decision.action == "continue"
    assert after.decision.scope == continuous.decision.scope == A
    assert after.ledger == continuous.ledger
    checks = ae.check_budget(after.ledger.budget, {"tools": 1, "corrections": 1, "requests": 1}).checks
    assert [checks["task", k].remaining for k in ("tools", "corrections", "requests")] == [1, 0, 1]


def test_saved_response_defaults_to_pending_until_business_confirms_verification():
    point = start()
    ref = ae.CallRef("request", "turn1", "model", A)
    reserved = ae.reserve_work(point.accepted, point.ledger, CURRENT, ae.WorkRequest(ref))
    point = replace(point, ledger=ae.record_call(reserved.ledger, ref, "saved").ledger)
    assert ae.resume(point, CURRENT, BASIS).decision.action == "verify_response"
    verified = ae.verify(point.accepted, ae.ExecutionFeedback(A, local=True))
    checked = replace(point, accepted=verified, completed=verified.scope, pending_responses=frozenset())
    assert ae.resume(checked, CURRENT, BASIS).decision.scope == BOTH - A
