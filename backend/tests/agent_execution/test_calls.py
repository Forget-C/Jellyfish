"""调用归属、预占及回执核算。"""

import pytest

from app.agent_execution import BudgetLayer, CallLedger, CallRef, ExecutionBudget, record_call


def ledger(limit=5):
    return CallLedger(ExecutionBudget({
        scope: BudgetLayer({"requests": limit, "tools": limit})
        for scope in ("task", "operation")
    }))


MODEL = CallRef("m1", "chapter", "model")


def test_prepare_check_and_cancel_before_dispatch():
    initial = ledger()
    for event in ("prepare", "authorize"):
        assert record_call(initial, MODEL, event).ledger == initial
    held = record_call(initial, MODEL, "reserve", approved=True).ledger
    assert held.calls["m1"].reserved == {"requests": 1}
    released = record_call(held, MODEL, "unsent").ledger
    assert not released.calls["m1"].reserved
    for layer in released.budget.layers.values():
        assert layer.reserved["requests"] == 0
        assert not layer.settled


@pytest.mark.parametrize("outcome", ["rejected", "failed", "rate_limited", "timeout", "success"])
def test_known_dispatch_charged_once_even_when_outcome_arrives_after_uncertainty(outcome):
    held = record_call(ledger(), MODEL, "reserve", approved=True).ledger
    unknown = record_call(held, MODEL, "unknown").ledger
    assert unknown.calls["m1"].status == "unknown"
    assert unknown.calls["m1"].reserved == {"requests": 1}
    sent = record_call(unknown, MODEL, "sent").ledger
    assert sent.calls["m1"].settled == {"requests": 1}
    result = record_call(sent, MODEL, outcome).ledger
    assert result.calls["m1"].status == outcome
    for event in ("sent", outcome, "unknown", "unsent"):
        assert record_call(result, MODEL, event).ledger == result
    for layer in result.budget.layers.values():
        assert layer.reserved["requests"] == 0
        assert layer.settled == {"requests": 1}


def test_authorized_tool_executions_and_nested_model_dispatch():
    state = ledger()
    for index, owner in enumerate(("program", "agent", "empty_search", "recheck", "read_skill")):
        tool = CallRef(str(index), owner, "tool")
        for event in ("blocked", "internal_check", "preload", "reuse"):
            assert record_call(state, tool, event).reason == "unmetered"
        assert record_call(state, tool, "reserve").reason == "not_approved"
        state = record_call(state, tool, "reserve", approved=True).ledger
        assert record_call(state, tool, "sent").ledger == state
        state = record_call(state, tool, "executed").ledger
        assert record_call(state, tool, "reuse").ledger == state
        assert record_call(state, tool, "executed").ledger == state
        assert state.budget.layers["operation"].settled["tools"] == index + 1
    nested = CallRef("nested", "4", "model")
    state = record_call(state, nested, "reserve", approved=True).ledger
    for _ in range(3):
        state = record_call(state, nested, "success").ledger
    assert state.budget.layers["task"].settled == {"tools": 5, "requests": 1}


def test_parallel_receipts_and_new_attempts_need_independent_approval():
    other = CallRef("m2", "other", "model")
    state = record_call(ledger(3), MODEL, "reserve", approved=True).ledger
    state = record_call(state, other, "reserve", approved=True).ledger
    wrong = CallRef("m1", "other", "model")
    assert record_call(state, wrong, "success").reason == "unmatched"
    for _ in range(2):
        state = record_call(state, other, "failed").ledger
    assert state.calls["m1"].reserved == {"requests": 1}
    assert state.budget.layers["task"].reserved == {"requests": 1}
    state = record_call(state, MODEL, "success").ledger
    for name in ("fallback", "resend"):
        ref = CallRef(name, "other", "model")
        assert record_call(state, ref, "reserve").reason == "not_approved"
        assert record_call(state, ref, "sent").ledger == state
        fresh = record_call(state, ref, "reserve", approved=True).ledger
        final = record_call(fresh, ref, "sent").ledger
        assert final.budget.layers["operation"].settled == {"requests": 3}
        extra = CallRef("extra", "other", "model")
        assert record_call(final, extra, "reserve", approved=True).reason == "exhausted"


def test_tool_blocked_after_approval_releases_only_its_hold():
    tool = CallRef("t", "check", "tool")
    held = record_call(ledger(), tool, "reserve", approved=True).ledger
    state = record_call(held, tool, "blocked").ledger
    assert not state.calls["t"].reserved
    assert not state.budget.layers["operation"].settled


@pytest.mark.parametrize("ref", [
    CallRef("", "chapter", "model"), CallRef("id", " ", "tool"), CallRef("id", "chapter", "other"),
])
def test_invalid_attempt_cannot_reserve(ref):
    with pytest.raises(ValueError):
        record_call(ledger(), ref, "reserve", approved=True)
