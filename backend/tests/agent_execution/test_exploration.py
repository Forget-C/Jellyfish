"""V1-11 按轮判断局部探索，调用仍逐次计量。"""

import pytest

from app import agent_execution as ae


HANDOFF = ae.Problem("提取", "眼镜", "15:17", "交接", "稿1")
OWNER = ae.Problem("提取", "眼镜", "38:45", "所属", "稿1")


def test_before_submission_unassigned_queries_share_only_the_current_step():
    first = ae.Exploration().observe("首句", (ae.Query(), ae.Query()))
    assert first.misses == {"首句": 1}
    second = first.observe("结尾", (ae.Query(),))
    assert second.misses == {"首句": 1, "结尾": 1}
    assert second.observe("首句", (ae.Query(),)).misses == {"首句": 2, "结尾": 1}


def test_three_actual_checks_advance_only_handoff_in_either_order():
    initial = ae.Exploration().observe("核对", (ae.Query(HANDOFF), ae.Query(OWNER)))
    source = ae.Finding(HANDOFF, "obtained", "15:17")
    queries = (ae.Query(HANDOFF), ae.Query(HANDOFF, (source,)), ae.Query(OWNER))
    for order in ((0, 1, 2), (2, 1, 0), (1, 0, 2)):
        ledger = ae.CallLedger(ae.ExecutionBudget({k: ae.BudgetLayer({"tools": 3}) for k in ("task", "operation")}))
        refs = tuple(ae.CallRef(str(i), "核对", "tool") for i in range(3))
        for ref in refs:
            ledger = ae.record_call(ledger, ref, "reserve", approved=True).ledger
        for index in order:
            ledger = ae.record_call(ledger, refs[index], "executed").ledger
        result = initial.observe("核对", tuple(queries[i] for i in order))
        assert ledger.budget.layers["task"].settled == {"tools": 3}
        assert result.progress.gains == {source}
        assert result.misses == {HANDOFF: 0, OWNER: 2}
        assert result.reasons == {HANDOFF: {"progress"}, OWNER: {"no_progress"}}
        repeated = result.observe("核对", (ae.Query(),) + queries[:2])
        assert repeated.misses == {HANDOFF: 1, OWNER: 2, "核对": 1}


def test_recovery_and_failures_preserve_misses_but_active_reads_consume_a_round():
    initial = ae.Exploration().observe("核对", (ae.Query(OWNER),))
    reread = ae.Finding(OWNER, "reread", "进度")
    recovery = initial.observe("核对", (ae.Query(OWNER, (reread,)),))
    assert recovery.misses == initial.misses
    assert recovery.reasons == {OWNER: {"reread"}}
    faults = ("invalid_parameters", "ineligible", "service_failure")
    failed = recovery.observe("核对", tuple(ae.Query(OWNER, error=e) for e in faults))
    assert failed.reasons == {OWNER: set(faults)}
    assert failed.misses == initial.misses
    active = failed.observe("核对", (ae.Query(OWNER, (reread,)), ae.Query(OWNER)))
    assert active.misses == {OWNER: 2}
    assert "no_progress" in active.reasons[OWNER]


def test_exploration_requires_step_and_cannot_report_progress_as_an_error():
    with pytest.raises(ValueError):
        ae.Exploration().observe("  ", (ae.Query(),))
    with pytest.raises(ValueError):
        ae.Exploration().observe("核对", (ae.Query(error="progress"),))
