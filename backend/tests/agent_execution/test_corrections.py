"""V1-07 诊断与实际处理的边界。"""

import pytest

from app.agent_execution import (
    BudgetLayer, CallLedger, CallRef, Correction, NecessaryStep, TokenRequest,
    ExecutionBudget, Problem, record_call,
)


END = Problem("split", "chapter", "end", "offset", "v1")
START = Problem("split", "chapter", "start", "offset", "v1")
FIX = Correction("range", "semantic", frozenset({START, END}))


def initial(limit=1):
    layer = BudgetLayer({"requests": 20, "tools": 10, "corrections": limit})
    return CallLedger(ExecutionBudget({"task": layer, "operation": layer}))


def run(progress, name, correction=None, kind="model"):
    ref = CallRef(name, "assistant", kind)
    reserved = record_call(progress, ref, "reserve", correction=correction, approved=True)
    assert reserved.reason == "reserved"
    return record_call(reserved.ledger, ref, "success" if kind == "model" else "executed").ledger


@pytest.mark.parametrize("wrong", [False, True])
def test_only_actual_work_after_diagnosis_starts_round(wrong):
    state = initial()
    counts = []
    actions = [("query", None, "tool"), ("wrong" if wrong else "correct", None, "model")]
    if wrong:
        actions.extend([("lookup", FIX, "tool"), ("adjust", FIX, "model")])
    actions.append(("review", None, "model"))
    for action in actions:
        state = run(state, *action)
        counts.append(state.budget.layers["task"].settled.get("corrections", 0))
    assert counts == ([0, 0, 1, 1, 1] if wrong else [0, 0, 0])
    if wrong:
        assert state.rounds["range"] == FIX


def test_unknown_first_attempt_waits_then_releases_or_charges_once():
    ref = CallRef("first", "a", "model")
    reserved = record_call(initial(2), ref, "reserve", correction=FIX, approved=True).ledger
    unknown = record_call(reserved, ref, "unknown").ledger
    assert not unknown.rounds
    assert unknown.budget.layers["task"].reserved["corrections"] == 1
    other = CallRef("next", "b", "model")
    assert record_call(unknown, other, "reserve", approved=True, correction=FIX).reason == "verify"
    released = record_call(unknown, ref, "unsent").ledger
    assert released.budget.layers["task"].reserved["corrections"] == 0
    assert not released.rounds
    resumed = record_call(unknown, ref, "timeout").ledger
    assert record_call(resumed, ref, "timeout").ledger == resumed
    resumed = run(resumed, "resume", FIX)
    assert resumed.budget.layers["operation"].settled == {"requests": 2, "corrections": 1}


def test_structure_and_semantics_share_limit_across_agents_and_retries():
    structure = Correction("shape", "structure", frozenset({END}))
    state = run(initial(2), "invalid-structure-repair", structure)
    for name in ("batch", "network-resend"):
        state = run(state, name)
    normalized = record_call(state, CallRef("normalize", "program", "tool"), "internal_check")
    assert normalized.ledger == state
    state = run(state, "repair-range", FIX)
    assert state.rounds == {"shape": structure, "range": FIX}
    assert state.budget.layers["operation"].settled == {"requests": 4, "corrections": 2}
    ref = CallRef("third", "delegate", "model")
    for diagnosis, reason in [
        (Correction("other", "semantic", FIX.problems), "exhausted"),
        (Correction("range", "structure", FIX.problems), "conflict"),
    ]:
        decision = record_call(state, ref, "reserve", correction=diagnosis, approved=True)
        assert decision.reason == reason
        assert decision.ledger == state


@pytest.mark.parametrize("key,kind,problems", [
    (" ", "structure", {END}), ("id", "retry", {END}), ("id", "semantic", set()),
])
def test_rejects_incomplete_diagnosis(key, kind, problems):
    with pytest.raises(ValueError):
        Correction(key, kind, frozenset(problems))


def test_correction_converts_whole_planned_request_once():
    need = {"requests": 1, "input": 28, "output": 12, "corrections": 1}
    state = CallLedger(ExecutionBudget(
        {scope: BudgetLayer(need) for scope in ("task", "operation")},
        plan={"repair": NecessaryStep(need)},
    ))
    ref = CallRef("repair", "a", "model")
    result = record_call(state, ref, "reserve", approved=True, correction=FIX, step="repair",
                         tokens=TokenRequest(1, 2, 3, 4, 5, 6, 7, 12))
    assert result.ledger.calls["repair"].reserved == need
    assert not result.ledger.budget.plan
    sent = record_call(result.ledger, ref, "sent").ledger
    assert sent.calls["repair"].reserved == {"input": 28, "output": 12}
    assert sent.calls["repair"].settled == {"requests": 1, "corrections": 1}
