"""V1-12 停滞、往返和有条件重评。"""

import pytest

from app import agent_execution as ae


OWNER = ae.Problem("提取", "眼镜", "38:45", "所属", "稿1", frozenset({"交接"}))
HANDOFF = ae.Problem("提取", "眼镜", "15:17", "交接", "稿1")


def test_alternative_is_required_until_each_limit_is_reached():
    watch = ae.Exploration(limits={HANDOFF: 3})
    queries = (ae.Query(OWNER), ae.Query(HANDOFF), ae.Query())
    first = watch.observe("首句", queries)
    assert first.stop_reason(OWNER) == "no_progress"
    assert first.stop_reason(OWNER, alternative=True) is None
    second = first.observe("首句", queries)
    assert second.stop_reason(OWNER, alternative=True) == "no_progress"
    assert second.stop_reason("首句", alternative=True) == "no_progress"
    assert second.stop_reason(HANDOFF, alternative=True) is None
    assert second.observe("首句", queries).stop_reason(HANDOFF, alternative=True) == "no_progress"


@pytest.mark.parametrize("limit", [0, -1, True, 1.5, float("inf")])
def test_requires_a_finite_positive_round_limit(limit):
    with pytest.raises(ValueError):
        ae.Exploration(limits={OWNER: limit})


@pytest.mark.parametrize("states, reason", [
    (("甲拥有", "甲拥有"), "no_progress"),
    (("甲拥有", "乙拥有", "甲拥有"), "judgment_cycle"),
    (("甲拥有", "乙拥有", "丙拥有", "甲拥有"), "judgment_cycle"),
])
def test_known_combinations_stop_even_when_a_local_diagnosis_changes(states, reason):
    watch = ae.Exploration(limits={OWNER: 5})
    for state in states:
        judgment = ae.Judgment(state, "交接与所属冲突", "查物主")
        watch = watch.observe("核对", (ae.Query(OWNER),), judgments={OWNER: judgment})
    assert watch.stop_reason(OWNER, alternative=True) == reason
    assert watch.stop_reason(HANDOFF) is None


def test_repeated_candidate_with_an_alternative_can_use_remaining_rounds():
    judgment = ae.Judgment("甲拥有", "交接与所属冲突", "查物主")
    query = ae.Query(OWNER, (ae.Finding(OWNER, "diagnosis"),))
    first = ae.Exploration().observe("核对", (query,), judgments={OWNER: judgment})
    repeated = first.observe("核对", (query,), judgments={OWNER: judgment}, alternatives={OWNER})
    assert repeated.stop_reason(OWNER, alternative=True) is None


def test_invalid_judgment_references():
    with pytest.raises(ValueError):
        ae.Judgment("候选", " ", "回读")


PERMITTED = dict(authorized=True, within_limits=True, terminal=False)


def stalled(watch):
    for _ in range(2):
        watch = watch.observe("核对", (ae.Query(OWNER),))
    return watch


@pytest.mark.parametrize("kind, meaning", [
    ("obtained", "出处"), ("counterevidence", "甲否认"),
    ("effective_decision", "人工确认"), ("dependency_released", "交接"),
])
def test_only_fresh_related_facts_reopen_one_problem_once(kind, meaning):
    stopped = stalled(ae.Exploration().observe("核对", (ae.Query(HANDOFF),)))
    fact = ae.Finding(OWNER, kind, meaning)
    renewed = stopped.reassess(fact, **PERMITTED)
    assert renewed.stop_reason(OWNER) is None
    assert renewed.misses[HANDOFF] == 1
    assert stopped.stop_reason(OWNER) == "no_progress"
    duplicate = ae.Finding(OWNER, kind, meaning, label="另一位助手")
    assert stalled(renewed).reassess(duplicate, **PERMITTED).stop_reason(OWNER) == "no_progress"


@pytest.mark.parametrize("change", [{"terminal": True}, {"authorized": False}, {"within_limits": False}])
def test_reassessment_cannot_override_other_constraints(change):
    fact = ae.Finding(OWNER, "counterevidence", "甲否认")
    stopped = stalled(ae.Exploration())
    assert stopped.reassess(fact, **(PERMITTED | change)) == stopped


@pytest.mark.parametrize("fact", [
    ae.Finding(HANDOFF, "counterevidence", "甲否认"),
    ae.Finding(OWNER, "counterevidence", "甲否认", reliable=False),
    ae.Finding(OWNER, "dependency_released", "服装"),
    ae.Finding(OWNER, "reread", "新助手恢复"),
    ae.Finding(OWNER, "diagnosis", "换名"),
])
def test_unrelated_changes_or_more_capacity_do_not_reopen(fact):
    stopped = stalled(ae.Exploration())
    restored = stopped.observe("关联重试", (ae.Query(OWNER, (fact,)),))
    assert restored.reassess(fact, **PERMITTED).stop_reason(OWNER, alternative=True) == "no_progress"


def test_regression_cycle_survives_recovery_until_related_counterevidence_is_authorized():
    watch = ae.Exploration()
    for state in ("交接未核实，物主甲", "交接已核实，物主未知", "交接未核实，物主甲"):
        judgment = ae.Judgment(state, "两项不能同时成立", "对照原文")
        query = ae.Query(OWNER, (ae.Finding(OWNER, "judged", state),))
        watch = watch.observe("核对", (query,), judgments={OWNER: judgment})
    assert watch.stop_reason(OWNER) == "judgment_cycle"
    reread = ae.Query(OWNER, (ae.Finding(OWNER, "reread"),))
    recovered = watch.observe("恢复", (reread, ae.Query(OWNER, error="service_failure")))
    assert recovered.stop_reason(OWNER) == "judgment_cycle"
    assert "service_failure" in recovered.reasons[OWNER]
    fact = ae.Finding(OWNER, "counterevidence", "甲否认")
    updated = recovered.observe("独立查证", (ae.Query(HANDOFF, (fact,)),))
    assert updated.stop_reason(OWNER) == "judgment_cycle"
    for limit, expected in ((1, "judgment_cycle"), (2, None)):
        layer = ae.BudgetLayer({"corrections": limit}, settled={"corrections": 1})
        budget = ae.ExecutionBudget({"task": layer, "operation": layer})
        allowed = ae.check_budget(budget, {"corrections": 1}).reason == "allow"
        result = updated.reassess(fact, authorized=True, within_limits=allowed, terminal=False)
        assert result.stop_reason(OWNER) == expected


def test_same_diagnosis_with_fresh_counterevidence_is_not_a_stale_retry():
    judgment = ae.Judgment("甲拥有", "交接与所属冲突", "查物主")
    diagnosis = ae.Finding(OWNER, "diagnosis", label="物主未明")
    first = ae.Exploration().observe(
        "核对", (ae.Query(OWNER, (diagnosis,)),), judgments={OWNER: judgment},
    )
    renamed = ae.Finding(OWNER, "diagnosis", label="尚未确定归属")
    denial = ae.Finding(OWNER, "counterevidence", "甲否认")
    queries = (ae.Query(OWNER, (renamed,)), ae.Query(OWNER, (denial,)))
    for order in (queries, queries[::-1]):
        updated = first.observe("关联重试", order, judgments={OWNER: judgment})
        assert updated.progress.gains == {denial}
        assert updated.progress.unresolved == {OWNER}
        assert updated.stop_reason(OWNER) is None
        repeated = updated.observe("再核对", order, judgments={OWNER: judgment})
        assert repeated.stop_reason(OWNER, alternative=True) == "no_progress"
