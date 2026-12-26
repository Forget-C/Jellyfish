"""V1-09、17 按原调用核实外发和失权后的消耗。"""

from dataclasses import replace

import pytest

from app.agent_execution import (
    BudgetLayer, CallLedger, CallRef, ExecutionBudget, TokenRequest, TokenUsage,
    check_dispatch, record_call,
)

REF = CallRef("first", "claim1", "model", frozenset({"a"}))
REQUEST = TokenRequest(10000, 0, 0, 0, 0, 0, 0, 4000)
TOKENS = {"input": 10000, "output": 4000}
HELD = TOKENS | {"requests": 1}


def reserve(ledger, ref=REF, **options):
    return record_call(ledger, ref, "reserve", tokens=REQUEST, approved=True, **options)


def initial():
    layer = BudgetLayer({"requests": 2, "input": 20000, "output": 8000})
    return reserve(CallLedger(ExecutionBudget({"operation": layer, "task": layer}))).ledger


@pytest.mark.parametrize("event, pending", [
    ("unsent", {}), ("unknown", HELD), ("sent", TOKENS), ("partial", TOKENS),
])
def test_interruption_actions(event, pending):
    ledger = record_call(initial(), REF, event).ledger
    assert ledger.calls["first"].reserved == pending
    for lookup in (True, False):
        result = check_dispatch(ledger, REF, can_lookup=lookup)
        assert (result.reason, result.scope) == (event, REF.scope)
        expected = "reapply" if event == "unsent" else ("lookup" if lookup else "hold")
        assert result.action == expected


@pytest.mark.parametrize("event", ["unknown", "sent", "partial"])
def test_only_scoped_risk_acceptance_allows_fresh_application(event):
    ledger = record_call(initial(), REF, event).ledger
    for attempt in ("retry", "fallback", "format"):
        new = replace(REF, call_id=attempt, owner="claim2")
        assert reserve(ledger, new).reason == "duplicate_risk"
    independent = replace(new, scope=frozenset({"b"}))
    assert reserve(ledger, independent).reason == "reserved"
    for wrong in (new, replace(REF, scope=independent.scope)):
        assert reserve(ledger, new, accepted_risks=(wrong,)).reason == "duplicate_risk"
    assert record_call(ledger, new, "reserve", accepted_risks=(REF,)).reason == "not_approved"
    fresh = reserve(ledger, new, accepted_risks=(REF,))
    assert fresh.reason == "reserved"
    assert fresh.ledger.calls["first"] == ledger.calls["first"]
    assert fresh.ledger.budget.layers["operation"].limits == ledger.budget.layers["operation"].limits


def test_late_receipt_only_updates_cumulative_charges():
    frozen = record_call(initial(), REF, "unknown").ledger
    usage = TokenUsage(7000, 1500)
    ledger = record_call(frozen, REF, "late", usage=usage).ledger
    assert check_dispatch(ledger, REF).action == "account_only"
    assert frozen.calls["first"].reserved == HELD
    assert frozen.calls["first"].status == "unknown"
    layer = ledger.budget.layers["operation"]
    assert layer.settled == {"requests": 1, "input": 7000, "output": 1500}
    assert not any(layer.reserved.values())
    assert record_call(ledger, REF, "late", usage=usage).ledger == ledger
    assert record_call(ledger, REF, "saved").reason == "conflict"
    other = replace(REF, call_id="second", owner="claim2")
    next_task = reserve(ledger, other).ledger
    for ref, event, reason in [
        (REF, "late", "conflict"),
        (replace(REF, owner="claim2"), "late", "unmatched"),
        (other, "unverified", "unverified"),
    ]:
        result = record_call(next_task, ref, event, usage=TokenUsage(8000, 2000))
        assert result.reason == reason
        assert result.ledger == next_task
    assert next_task.calls["second"].reserved == HELD


@pytest.mark.parametrize("event, action", [("saved", "verify_response"), ("late", "account_only")])
def test_only_eligible_saved_response_can_resume_after_rechecks(event, action):
    partial = record_call(initial(), REF, "partial").ledger
    ledger = record_call(partial, REF, event, usage=TokenUsage(output=0)).ledger
    assert ledger.calls["first"].reserved == {"input": 10000}
    for eligible, basis in ((False, True), (True, False), (True, True)):
        result = check_dispatch(ledger, REF, eligible=eligible, basis_current=basis)
        assert result.reason == event
        expected = action if eligible and basis or event == "late" else "recheck"
        assert result.action == expected


@pytest.mark.parametrize("scope", ["a", frozenset({" "}), frozenset({1})])
def test_invalid_risk_scope_cannot_establish_independence(scope):
    with pytest.raises(ValueError):
        reserve(initial(), replace(REF, call_id="invalid", scope=scope))


def test_one_risk_consent_cannot_release_the_other_call_or_increase_capacity():
    layer = BudgetLayer({"requests": 3})
    ledger = CallLedger(ExecutionBudget({"operation": layer, "task": layer}))
    second = replace(REF, call_id="second")
    for ref in (REF, second):
        ledger = record_call(ledger, ref, "reserve", approved=True).ledger
    for ref in (REF, second):
        ledger = record_call(ledger, ref, "unknown").ledger
        assert check_dispatch(ledger, ref, can_lookup=True).action == "lookup"

    retry = replace(REF, call_id="retry")
    for consent in (REF, second):
        denied = record_call(ledger, retry, "reserve", approved=True, accepted_risks=(consent,))
        assert denied.reason == "duplicate_risk" and denied.ledger == ledger

    reconciled = record_call(ledger, second, "late").ledger
    assert record_call(reconciled, retry, "reserve", approved=True, accepted_risks=(second,)).reason == "duplicate_risk"
    allowed = record_call(reconciled, retry, "reserve", approved=True, accepted_risks=(REF,))
    assert allowed.reason == "reserved" and allowed.ledger.calls[REF.call_id] == ledger.calls[REF.call_id]
    for level in allowed.ledger.budget.layers.values():
        assert level.limits == {"requests": 3} and not level.increments
        assert level.settled == {"requests": 1} and level.reserved == {"requests": 2}
