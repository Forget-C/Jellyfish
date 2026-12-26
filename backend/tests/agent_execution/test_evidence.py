"""V1-10 按稳定业务含义核实每个问题的进展。"""

from dataclasses import replace

import pytest

from app import agent_execution as ae


MISSING = ae.Problem("提取", "眼镜", "15:17", "缺端", "稿1", frozenset({"交接"}))


def report(*findings):
    return ae.ExecutionFeedback(frozenset(), findings=findings)


def test_first_actionable_diagnosis_is_progress_but_still_unresolved():
    vague = ae.Finding(MISSING, "failure")
    initial = ae.ExecutionProgress().observe(report(vague))
    assert not initial.gains
    diagnosis = ae.Finding(MISSING, "diagnosis", label="缺少接收方")
    first = initial.observe(report(diagnosis))
    assert first.gains == {diagnosis}
    assert first.unresolved == {MISSING}
    renamed = replace(diagnosis, label="未填收件人")
    assert not first.observe(report(renamed)).gains
    elsewhere = replace(diagnosis, problem=replace(MISSING, location="38:45"))
    assert first.observe(report(elsewhere)).gains == {elsewhere}


def test_exact_source_after_full_text_stays_pending_until_delivery_and_judgment():
    full = ae.Finding(MISSING, "obtained", "全文")
    start = ae.ExecutionProgress().observe(report(full, replace(full, kind="delivered")))
    source = ae.Finding(MISSING, "obtained", "15:17", label="ref1")
    found = start.observe(report(source))
    assert found.gains == {source}
    assert found.awaiting_delivery == {source}
    repeated = found.observe(report(replace(source, label="ref2")))
    assert not repeated.gains and not repeated.neutral
    recovery = found.observe(report(replace(source, kind="reread")))
    assert recovery.neutral == {MISSING}
    assert recovery.facts == found.facts and not recovery.gains
    sent = found.observe(report(replace(source, kind="delivered")))
    assert not sent.awaiting_delivery and sent.unresolved == {MISSING}
    judgment = ae.Finding(MISSING, "judged", "交接成立")
    judged = sent.observe(report(judgment))
    assert judgment in judged.facts and judged.unresolved == {MISSING}
    solved = judged.observe(report(ae.Finding(MISSING, "resolved")))
    assert not solved.unresolved


@pytest.mark.parametrize("condition", ["complete", "authorized", "narrows"])
def test_empty_search_requires_full_authorized_check_that_narrows_scope(condition):
    empty = ae.Finding(MISSING, "empty", "排除访客", search=ae.Search(True, True, True))
    insufficient = replace(empty, search=replace(empty.search, **{condition: False}))
    failed = ae.ExecutionProgress().observe(report(insufficient))
    assert not failed.gains
    exclusion = failed.observe(report(empty))
    assert exclusion.gains == {ae.Finding(MISSING, "exclusion", "排除访客")}
    assert not exclusion.observe(report(replace(empty, label="换词重查"))).gains


def test_only_reliable_facts_advance_their_own_problem_and_preserve_results():
    owner = replace(MISSING, nature="所属")
    uncertain = ae.Finding(owner, "counterevidence", "38:45", reliable=False)
    checked = replace(uncertain, reliable=True)
    coverage = ae.Finding(MISSING, "coverage", "34:46")
    narrowed = ae.Finding(owner, "narrowed", "仅余工程师与林渡")
    result = ae.Finding(MISSING, "verified_result", "交接记录-1")
    first = ae.ExecutionProgress().observe(report(uncertain, coverage, result))
    assert first.gains == {coverage, result}
    assert first.unresolved == {owner, MISSING}
    second = first.observe(report(checked, narrowed, result))
    assert second.gains == {checked, narrowed}
    assert result in second.facts


@pytest.mark.parametrize("kind", ["obtained", "unknown", "empty"])
def test_unsubstantiated_claim_is_not_a_gain(kind):
    assert not ae.ExecutionProgress().observe(report(ae.Finding(MISSING, kind))).gains


def test_verify_keeps_open_diagnosis_even_when_full_scope_is_reported():
    from app.core.identity import Principal

    scope = frozenset({"眼镜"})
    context = ae.ExecutionContext(
        Principal(user={"user_id": "u", "display_name": "作者"},
                  membership={"tenant_id": "t", "is_tenant_admin": False}),
        "task", "任务", "操作", "提取", scope, "稿1", scope,
    )
    accepted = ae.admit(context, ae.ExecutionPolicy(2, 0, 0))
    diagnosis = ae.Finding(MISSING, "diagnosis")
    feedback = ae.ExecutionFeedback(scope, findings=(diagnosis,))
    result = ae.verify(accepted, feedback)
    assert result.reason == "unresolved"
    assert not result.outcome.goal_met
    assert result.progress.unresolved == {MISSING}
    for other in (replace(MISSING, basis="旧稿"), replace(MISSING, goal="改写")):
        stale = replace(diagnosis, problem=other)
        assert ae.verify(accepted, report(stale)).action == "reject"


@pytest.mark.parametrize("change", [
    {"goal": "复核"}, {"object_ref": "镜盒"}, {"nature": "所属"},
    {"basis": "稿2"}, {"dependencies": frozenset({"归还"})},
])
def test_independent_problem_identity_preserves_both_diagnoses(change):
    other = replace(MISSING, **change)
    progress = ae.ExecutionProgress().observe(report(ae.Finding(MISSING, "diagnosis")))
    fresh = ae.Finding(other, "diagnosis")
    next_progress = progress.observe(report(fresh))
    assert next_progress.gains == {fresh}
    assert next_progress.unresolved == {MISSING, other}
