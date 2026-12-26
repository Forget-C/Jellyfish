"""V1-08 按同一操作内的真实活跃区间核算时间。"""

import pytest

from app import agent_execution as ae
from app.core.identity import Principal


def task(name):
    principal = Principal(user=dict(user_id="u", display_name="作者"),
                          membership=dict(tenant_id="t", is_tenant_admin=False))
    scope = frozenset({"a"})
    context = ae.ExecutionContext(principal, "task", name, "op", "精简", scope, "v1", scope)
    budget = ae.ExecutionBudget({
        "task": ae.BudgetLayer({"seconds": 30, "requests": 2}),
        "operation": ae.BudgetLayer({"seconds": 90, "requests": 6}),
    })
    return ae.admit(context, ae.ExecutionPolicy(2, 0, 0), budget=budget)


def operation(work):
    return ae.Operation(ae.operation_key(work.context, "改写"), "op",
                        work.capacity.budget.layers["operation"])


@pytest.mark.parametrize("names, total", [(("a", "b", "c"), 90), (("a", "a", "a"), 30)])
def test_parallel_activity_is_counted_once_per_task(names, total):
    op = operation(task("a"))
    for name in names:
        work = task(name)
        op = op.record_time(work, ae.Activity("model", 0, 30))
        assert op.ledger(work).budget.layers["task"].settled["seconds"] == 30
    assert op.total.settled["seconds"] == total


def test_resume_unions_only_active_segments_including_trusted_interrupted_tail():
    work = task("a")
    op = operation(work).record_time(
        work, ae.Activity("tool", 6, 12), ae.Activity("model", 0, 9),
        ae.Activity("review", 3, 5), ae.Activity("queue", 12, 18),
        ae.Activity("human_wait", 18, 45), ae.Activity("released_wait", 45, 60),
    )
    assert op.total.settled == {"seconds": 12}
    op = op.record_time(work, ae.Activity("retry_wait", 60, 64),
                        ae.Activity("review", 64, None, trusted_until=67),
                        ae.Activity("downtime", 67, 120))
    assert op.total.settled == {"seconds": 19}
    op = op.record_time(work, ae.Activity("model", 120, 125), ae.Activity("tool", 6, 12))
    assert op.ledger(work).budget.layers["task"].settled == {"seconds": 24}
    assert op.total.settled == {"seconds": 24}


@pytest.mark.parametrize("args", [
    ("other", 0, 1), ("model", True, 2), ("tool", 0, -1), ("review", 3, 2),
    ("model", 2, None), ("model", 2, None, 1), ("tool", 0, 2, 5), ("queue", 0, 1.5),
])
def test_invalid_interval_cannot_reduce_or_silently_skip_usage(args):
    with pytest.raises(ValueError):
        ae.Activity(*args)


def test_exhausted_time_stops_new_work_but_allows_settlement_and_finish():
    work = task("a")
    op = operation(work).record_time(work, ae.Activity("model", 0, 30))
    ledger = op.ledger(work)
    attempt = ae.record_call(ledger, ae.CallRef("new", "a", "model"), "reserve", approved=True)
    assert attempt.reason == "exhausted"
    assert attempt.capacity.checks["task", "seconds"].reason == "exhausted"
    assert attempt.ledger == ledger
    assert ae.check_budget(ledger.budget, {"seconds": 0}).reason == "allow"
    assert ae.verify(work, ae.ExecutionFeedback(work.scope)).action == "finish"


def test_planned_duration_checked_once_and_actual_time_survives_receipt():
    work = task("a")
    op = operation(work).record_time(work, ae.Activity("review", 0, 28))
    ledger = op.ledger(work)
    plan = {"retry": ae.NecessaryStep({"seconds": 2})}
    ledger = ae.CallLedger(ae.plan_budget(ledger.budget, plan).budget, active=ledger.active)
    ref = ae.CallRef("new", "a", "model")
    result = ae.record_call(ledger, ref, "reserve", approved=True, step="retry")
    assert result.reason == "reserved"
    assert result.ledger.budget.layers["task"].reserved == {"requests": 1}
    done = ae.record_call(result.ledger, ref, "success").ledger
    assert done.active == ((0, 28),)
    assert done.budget.layers["task"].settled == {"seconds": 28, "requests": 1}


def test_recording_time_requires_both_budget_layers():
    work = task("a")
    op = ae.Operation(ae.operation_key(work.context, "改写"), "op", ae.BudgetLayer({"requests": 3}))
    with pytest.raises(ValueError):
        op.record_time(work, ae.Activity("review", 0, 3))


def test_call_time_check_cannot_mask_invalid_reservation():
    budget = task("a").capacity.budget
    with pytest.raises(ValueError):
        ae.reserve_budget(budget, {"seconds": -1}, active_call=True)
