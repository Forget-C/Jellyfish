"""V1-09 完整输入、逐项结算及待核实用量。"""

from dataclasses import replace

import pytest

from app.agent_execution import (
    BudgetLayer, CallLedger, CallRef, ExecutionBudget, NecessaryStep, TokenRequest, TokenUsage, record_call,
)

REF = CallRef("first", "chapter", "model")
REQUEST = TokenRequest(1, 2, 3, 4, 5, 6, 7, 12)
NEED = {"requests": 1, "input": 28, "output": 12}


def initial():
    return CallLedger(ExecutionBudget(
        {scope: BudgetLayer(NEED) for scope in ("task", "operation")},
        model={"input": 28, "output": 12},
        plan={"review": NecessaryStep(NEED)},
    ))


def reserve(state):
    return record_call(state, REF, "reserve", approved=True, tokens=REQUEST, step="review")


def test_full_input_and_output_limit_convert_plan_once():
    state = reserve(initial()).ledger
    assert not state.budget.plan
    assert state.calls["first"].reserved == NEED
    for layer in state.budget.layers.values():
        assert layer.reserved == NEED


@pytest.mark.parametrize("scope", ["model", "task", "operation"])
@pytest.mark.parametrize("key", ["input", "output"])
def test_single_and_cumulative_limits_each_block_whole_request(scope, key):
    budget = initial().budget
    if scope == "model":
        budget.model[key] -= 1
    else:
        budget.layers[scope].settled[key] = 1
    state = CallLedger(budget)
    result = reserve(state)
    assert result.reason == "exhausted"
    assert result.ledger == state


@pytest.mark.parametrize("value", [-1, True, 1.2])
def test_invalid_part_cannot_be_hidden_in_total(value):
    with pytest.raises(ValueError):
        record_call(initial(), REF, "reserve", approved=True, tokens=replace(REQUEST, history=value))


def test_metered_request_cannot_skip_token_reservation():
    state = CallLedger(replace(initial().budget, plan={}))
    with pytest.raises(ValueError):
        record_call(state, REF, "reserve", approved=True)


def test_unknown_then_sent_then_complete_response_without_usage_keeps_tokens():
    held = reserve(initial()).ledger
    unknown = record_call(held, REF, "unknown").ledger
    assert unknown.calls["first"].reserved == NEED
    assert reserve(unknown).reason == "duplicate"
    sent = record_call(unknown, REF, "sent").ledger
    complete = record_call(sent, REF, "success").ledger
    assert complete.calls["first"].status == "success"
    assert complete.calls["first"].reserved == {"input": 28, "output": 12}
    assert complete.calls["first"].settled == {"requests": 1}
    assert record_call(held, REF, "success").ledger == complete


@pytest.mark.parametrize("reported, pending", [
    ({"input": 0, "output": 0}, {}),
    ({"input": 18}, {"output": 12}),
    ({"output": 5}, {"input": 28}),
    ({"input": 20, "output": 7}, {}),
])
def test_real_usage_releases_only_matching_reservations(reported, pending):
    held = reserve(initial()).ledger
    usage = TokenUsage(**reported, cached=0, cost_micros=23)
    final = record_call(held, REF, "success", usage=usage).ledger
    call = final.calls["first"]
    assert call.status == "success"
    assert call.usage == usage
    assert call.reserved == pending
    assert call.settled == {"requests": 1, **reported}
    for layer in final.budget.layers.values():
        assert layer.settled == call.settled
        assert layer.reserved == {"requests": 0, "input": 0, "output": 0, **pending}
    assert record_call(final, REF, "success", usage=usage).reason == "duplicate"


def test_estimate_only_for_missing_field_then_authoritative_reconciliation():
    held = reserve(initial()).ledger
    usage = TokenUsage(input=0, estimated_input=24, estimated_output=9, source="local")
    result = record_call(held, REF, "success", usage=usage).ledger
    call = result.calls["first"]
    assert call.settled == {"requests": 1, "input": 0, "output": 9}
    assert call.usage.source == "local"
    assert not call.reserved
    actual = TokenUsage(output=2)
    final = record_call(result, REF, "success", usage=actual).ledger
    assert final.budget.layers["operation"].settled == {"requests": 1, "input": 0, "output": 2}
    assert record_call(final, REF, "success", usage=usage).ledger == final
    conflict = record_call(final, REF, "success", usage=TokenUsage(input=3))
    assert conflict.reason == "conflict"
    assert conflict.ledger == final


@pytest.mark.parametrize("kwargs", [
    {"estimated_input": 4}, {"estimated_output": 0, "source": " "},
    {"input": False}, {"output": -1}, {"cached": -1}, {"cost_micros": 2.5},
])
def test_invalid_usage(kwargs):
    with pytest.raises(ValueError):
        TokenUsage(**kwargs)


def test_parallel_supplement_and_conflict_preserve_other_reservations():
    state = CallLedger(ExecutionBudget({
        scope: BudgetLayer({"requests": 2, "input": 56, "output": 24})
        for scope in ("task", "operation")
    }))
    second = replace(REF, call_id="second")
    for ref in (REF, second):
        state = record_call(state, ref, "reserve", approved=True, tokens=REQUEST).ledger
    state = record_call(state, second, "success", usage=TokenUsage(output=6)).ledger
    wrong = TokenUsage(input=7, output=5)
    assert record_call(state, second, "success", usage=wrong).ledger == state
    final = record_call(state, second, "success", usage=TokenUsage(input=7)).ledger
    assert final.calls["first"].reserved == NEED
    for layer in final.budget.layers.values():
        assert layer.reserved == NEED
        assert layer.settled == {"requests": 1, "input": 7, "output": 6}
