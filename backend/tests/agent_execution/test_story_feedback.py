"""V1-19～22 只裁决业务已给出的反馈，短稿与原稿各自独立。"""

from dataclasses import replace

import pytest

from app import agent_execution as ae
from app.core.identity import Principal


AUTHOR = Principal(
    user={"user_id": "author", "display_name": "作者"},
    membership={"tenant_id": "studio", "is_tenant_admin": False},
)
BASIS = ae.BasisCheck(version_current=True, references_current=True, model=ae.ModelCheck("m", "m", True))


def start(draft, scope):
    context = ae.ExecutionContext(AUTHOR, "turn", draft, draft, "story", scope, draft, scope)
    accepted = ae.admit(context, ae.ExecutionPolicy(8, 16, 2))
    layer = ae.BudgetLayer(
        {"requests": 8, "tools": 16, "corrections": 2},
        settled={"requests": 5, "tools": 3, "corrections": 1},
    )
    budget = ae.ExecutionBudget({"task": layer, "operation": layer})
    rules = ae.ExecutionRules(accepted, ae.CallLedger(budget))
    assert rules.check({"requests": 3}).reason == "allow"
    assert rules.check({"requests": 4}).reason == "exhausted"
    return rules


def test_short_draft_finishes_with_three_requests_left():
    scope = frozenset({"handover", "ownership", "coverage"})
    rules = start("short-22", scope)
    current = ae.Eligibility(principal=AUTHOR, operation_id="short-22", scope=scope, access=True, approved=True)
    result = rules.decide(current, BASIS, ae.ExecutionFeedback(scope))
    decision = result.decision
    assert (decision.action, decision.reason, decision.scope) == ("finish", "goal_met", scope)
    assert decision.outcome.goal_met and decision.outcome.completed == scope
    assert result.ledger == rules.ledger


FIRST = ae.Problem("story", "opening", "[0,8)", "coverage", "original-46")
MISTAKE = ae.Problem("story", "mistake", "[27,33)", "attribution", "original-46")
VERIFIED = frozenset({"handover", "ownership"})
PENDING = frozenset({"opening", "mistake"})
ORIGINAL = ae.ExecutionFeedback(
    VERIFIED,
    findings=(ae.Finding(FIRST, "diagnosis"), ae.Finding(MISTAKE, "diagnosis")),
    gaps=(ae.GoalGap("opening", "coverage", "[0,8)"), ae.GoalGap("mistake", "attribution", "[27,33)")),
)
CURRENT = ae.Eligibility(principal=AUTHOR, operation_id="original-46", scope=frozenset({"opening"}),
                         access=True, approved=True)
LOOKUP = ae.WorkRequest(ae.CallRef("lookup", "original-46", "model", CURRENT.scope))


def original():
    return start("original-46", VERIFIED | PENDING)


@pytest.mark.parametrize("problem", [FIRST, MISTAKE])
def test_original_permits_lookup_without_claiming_resolution(problem):
    rules = original()
    scope = frozenset({problem.object_ref})
    work = replace(LOOKUP, ref=replace(LOOKUP.ref, scope=scope))
    result = rules.decide(replace(CURRENT, scope=scope), BASIS, ORIGINAL, work=work, problem=problem)
    decision = result.decision
    assert (decision.action, decision.reason, decision.scope) == ("continue", "reserved", scope)
    assert decision.outcome is None
    assert decision.progress.unresolved == {FIRST, MISTAKE}
    outcome = ae.verify(replace(rules.accepted, progress=decision.progress), ORIGINAL).outcome
    assert outcome.completed == VERIFIED and outcome.pending == PENDING
    assert not outcome.goal_met and not outcome.adopted


def test_no_useful_action_ends_with_both_gaps():
    rules = original()
    result = rules.decide(CURRENT, BASIS, ORIGINAL)
    decision = result.decision
    assert (decision.action, decision.reason, decision.scope) == ("finish", "unresolved", PENDING)
    assert not decision.outcome.goal_met
    assert decision.outcome.completed == VERIFIED and decision.outcome.feedback.gaps == ORIGINAL.gaps
    assert result.ledger == rules.ledger


def stalled():
    scan = (ae.Query(FIRST),)
    return ae.Exploration().observe("scan", scan).observe("scan", scan)


@pytest.mark.parametrize(("condition", "action", "reason"), [
    ("stalled", "stop", "no_progress"),
    ("human", "wait", "human_required"),
    ("unknown", "verify", "unknown"),
    ("review", "stop", "protected"),
])
def test_original_blocks_only_the_affected_lookup(condition, action, reason):
    rules = original()
    question = None
    if condition == "stalled":
        rules = replace(rules, exploration=stalled())
    elif condition == "human":
        question = ae.HumanQuestion(FIRST, "confirm-opening", True)
    elif condition == "unknown":
        previous = replace(LOOKUP, ref=replace(LOOKUP.ref, call_id="pending"))
        reserved = rules.decide(CURRENT, BASIS, ORIGINAL, work=previous)
        unknown = replace(rules, ledger=reserved.ledger).receipt(previous.ref, "unknown")
        rules = replace(rules, ledger=unknown.ledger, exploration=reserved.exploration)
    elif condition == "review":
        plan = {"review": ae.NecessaryStep({"requests": 3}, kind="review")}
        budget = ae.plan_budget(rules.ledger.budget, plan).budget
        rules = replace(rules, ledger=replace(rules.ledger, budget=budget))
    result = rules.decide(CURRENT, BASIS, ORIGINAL, work=LOOKUP, problem=FIRST, question=question)
    decision = result.decision
    assert (decision.action, decision.reason, decision.scope) == (action, reason, CURRENT.scope)
    assert decision.progress.unresolved == {FIRST, MISTAKE}
    assert decision.outcome is None and result.ledger == rules.ledger
    if question:
        assert result.condition == "confirm-opening"


def test_counterevidence_only_reopens_the_unresolved_question():
    rules = replace(original(), exploration=stalled())
    attribution = replace(CURRENT, scope=frozenset({"mistake"}))
    question = ae.HumanQuestion(MISTAKE, "confirm-attribution", True)
    waiting = rules.decide(attribution, BASIS, ORIGINAL, question=question)
    answer = ae.HumanAnswer(MISTAKE, "answer", "confirmed-attribution")
    answered = ae.check_human(replace(rules.accepted, progress=waiting.decision.progress),
                              attribution, BASIS, question, answer)
    history = replace(waiting.exploration, progress=answered.decision.progress)
    rules = replace(rules, exploration=history)
    feedback = replace(ORIGINAL, gaps=ORIGINAL.gaps[:1], findings=ORIGINAL.findings[:1])
    assert rules.decide(CURRENT, BASIS, feedback, work=LOOKUP, problem=FIRST).decision.reason == "no_progress"
    protected = rules.decide(
        attribution, BASIS, feedback, problem=MISTAKE,
        work=replace(LOOKUP, ref=replace(LOOKUP.ref, scope=attribution.scope)),
        evidence=ae.Finding(MISTAKE, "counterevidence", "other-source"),
    )
    assert protected.decision.reason == "decision_protected"
    assert protected.ledger == rules.ledger
    evidence = ae.Finding(FIRST, "counterevidence", "opening-source")
    result = rules.decide(CURRENT, BASIS, feedback, work=LOOKUP, problem=FIRST, evidence=evidence)
    decision = result.decision
    assert (decision.action, decision.reason, decision.scope) == ("continue", "reserved", CURRENT.scope)
    assert decision.progress.answers == {answer} and decision.progress.unresolved == {FIRST}
    assert evidence in decision.progress.facts and result.exploration.stop_reason(FIRST) is None


def test_revoked_late_response_only_settles_usage():
    rules = original()
    reserved = rules.decide(CURRENT, BASIS, ORIGINAL, work=LOOKUP)
    rules = replace(rules, ledger=reserved.ledger, exploration=reserved.exploration)
    sent = rules.receipt(LOOKUP.ref, "sent")
    rules = replace(rules, ledger=sent.ledger)
    revoked = replace(CURRENT, access=False)
    assert rules.decide(revoked, BASIS, ORIGINAL).decision.reason == "access_denied"
    late = rules.receipt(LOOKUP.ref, "late")
    assert late.ledger.calls["lookup"].status == "late"
    assert late.ledger.budget.layers["task"].settled["requests"] == 6
    rules = replace(rules, ledger=late.ledger)
    result = rules.decide(revoked, BASIS, ae.ExecutionFeedback(VERIFIED | PENDING))
    assert (result.decision.action, result.decision.reason) == ("stop", "access_denied")
    assert result.decision.outcome is None and result.exploration == reserved.exploration


def test_same_location_regression_blocks_completion():
    local = ae.ExecutionFeedback(VERIFIED, local=True, findings=(ae.Finding(FIRST, "resolved"),))
    accepted = ae.verify(original().accepted, local)
    result = ae.verify(accepted, ae.ExecutionFeedback(VERIFIED | PENDING, findings=ORIGINAL.findings[:1]))
    assert result.progress.unresolved == {FIRST}
    assert result.outcome.pending == CURRENT.scope and not result.outcome.goal_met


def test_reassessment_cannot_redo_effective_decision():
    rules = replace(original(), exploration=stalled())
    fact = ae.Finding(FIRST, "effective_decision", "answer:a")
    result = rules.decide(CURRENT, BASIS, ORIGINAL, work=LOOKUP, problem=FIRST, evidence=fact)
    assert result.decision.reason == "decision_protected" and result.ledger == rules.ledger
    assert fact in result.exploration.progress.facts


def test_feedback_allows_new_counterevidence_once():
    rules = replace(original(), exploration=stalled())
    fact = ae.Finding(FIRST, "counterevidence", "ref")
    feedback = replace(ORIGINAL, findings=(*ORIGINAL.findings, fact))
    result = rules.decide(CURRENT, BASIS, feedback, work=LOOKUP, problem=FIRST, evidence=fact)
    assert result.decision.reason == "reserved"
    history = result.exploration
    for _ in range(2):
        history = history.observe("scan", (ae.Query(FIRST),))
    replay = replace(rules, exploration=history).decide(
        CURRENT, BASIS, feedback, work=LOOKUP, problem=FIRST, evidence=fact,
    )
    assert replay.decision.reason == "no_progress"


def test_unattributed_scan_does_not_require_a_planned_share():
    history = ae.Exploration().observe("scan", (ae.Query(),))
    rules = replace(original(), exploration=history)
    assert rules.decide(CURRENT, BASIS, ORIGINAL, work=LOOKUP).decision.reason == "no_progress"
    scan = replace(LOOKUP, exploration_step="scan")
    assert rules.decide(CURRENT, BASIS, ORIGINAL, work=scan, alternative=True).decision.reason == "reserved"
    rules = replace(rules, exploration=history.observe("scan", (ae.Query(),)))
    for work in (LOOKUP, scan):
        assert rules.decide(CURRENT, BASIS, ORIGINAL, work=work, alternative=True).decision.reason == "no_progress"
    independent = replace(LOOKUP, exploration_step="other")
    assert rules.decide(CURRENT, BASIS, ORIGINAL, work=independent).decision.reason == "reserved"


def test_inference_only_tool_requires_available_model():
    rules = original()
    basis = replace(BASIS, model=ae.ModelCheck("m", "m", False))
    tool = replace(LOOKUP, ref=replace(LOOKUP.ref, kind="tool"), tool_value="inference")
    result = rules.decide(CURRENT, basis, ORIGINAL, work=tool)
    assert result.decision.reason == "model_disabled" and result.ledger == rules.ledger
    useful = replace(tool, tool_value="evidence")
    assert rules.decide(CURRENT, basis, ORIGINAL, work=useful).decision.reason == "reserved"


def test_active_problem_also_respects_effective_decision():
    rules = original()
    fact = ae.Finding(FIRST, "effective_decision", "answer:a")
    result = rules.decide(CURRENT, BASIS, ORIGINAL, work=LOOKUP, problem=FIRST, evidence=fact)
    assert result.decision.reason == "decision_protected" and result.ledger == rules.ledger
    assert fact in result.exploration.progress.facts


def test_replayed_material_keeps_resolution_until_a_new_diagnosis():
    page = ae.Finding(FIRST, "obtained", "page")
    diagnosis = ae.Finding(FIRST, "diagnosis")
    local = ae.ExecutionFeedback(VERIFIED, local=True, findings=(diagnosis, page, ae.Finding(FIRST, "resolved")))
    accepted = ae.verify(original().accepted, local)
    replay = ae.verify(accepted, ae.ExecutionFeedback(VERIFIED | PENDING, findings=(page,)))
    assert replay.outcome.goal_met and not replay.progress.unresolved and not replay.progress.gains
    regression = ae.verify(accepted, ae.ExecutionFeedback(VERIFIED | PENDING, findings=(diagnosis,)))
    assert regression.progress.unresolved == {FIRST} and not regression.progress.gains
    assert not regression.outcome.goal_met


def test_same_normalized_exclusion_does_not_reopen_after_resolution():
    empty = ae.Finding(FIRST, "empty", "index", search=ae.Search(True, True, True))
    local = ae.ExecutionFeedback(VERIFIED, local=True, findings=(empty, ae.Finding(FIRST, "resolved")))
    accepted = ae.verify(original().accepted, local)
    replay = ae.verify(accepted, ae.ExecutionFeedback(VERIFIED | PENDING, findings=(empty,)))
    assert replay.outcome.goal_met and not replay.progress.gains
