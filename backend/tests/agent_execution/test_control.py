"""V1-12/13/14/16 同一获准操作的动作裁决。"""

from dataclasses import replace

import pytest

from app import agent_execution as ae
from app.core.identity import Principal


USER = Principal(
    user={"user_id": "author", "display_name": "作者"},
    membership={"tenant_id": "studio", "is_tenant_admin": False},
)
ALL = frozenset("abc")
A = frozenset("a")
CONTEXT = ae.ExecutionContext(USER, "turn", "t", "op", "g", ALL, "v", ALL)
CURRENT = ae.Eligibility(principal=USER, operation_id="op", scope=A, access=True, approved=True)
BASIS = ae.BasisCheck(version_current=True, references_current=True, model=ae.ModelCheck("m", "m", True))
REF = ae.CallRef("first", "t", "model", A)
WORK = ae.WorkRequest(REF)
GAPS = ae.ExecutionFeedback(frozenset("bc"), gaps=(ae.GoalGap("a", "missing", "start"),))
DONE = ae.ExecutionFeedback(ALL)


def start():
    layer = ae.BudgetLayer({"requests": 2, "tools": 1})
    budget = ae.ExecutionBudget({"task": layer, "operation": layer})
    accepted = ae.admit(CONTEXT, ae.ExecutionPolicy(1, 0, 0), budget=budget)
    return ae.ExecutionRules(accepted, ae.CallLedger(accepted.capacity.budget))


def test_application_receipt_and_final_review():
    rules = start()
    assert rules.check({"requests": 1}).reason == "allow"
    result = rules.decide(CURRENT, BASIS, GAPS, work=WORK)
    assert result.decision.action == "continue"
    assert result.decision.scope == A
    rules = replace(rules, ledger=result.ledger)
    assert rules.check({"requests": 1}).reason == "verify"
    receipt = rules.receipt(REF, "success")
    assert receipt.ledger.budget.layers["task"].settled["requests"] == 1
    rules = replace(rules, ledger=receipt.ledger)
    pending = rules.decide(CURRENT, BASIS, DONE, work=WORK)
    assert (pending.decision.action, pending.decision.reason) == ("verify", "received")
    reviewed = frozenset({REF})
    finished = rules.decide(CURRENT, BASIS, DONE, work=WORK, reviewed=reviewed)
    assert finished.decision.action == "finish" and finished.decision.outcome.goal_met
    blocked = rules.decide(CURRENT, BASIS, GAPS, work=replace(WORK, ref=replace(REF, call_id="next")),
                           reviewed=reviewed)
    assert blocked.decision.reason == "exhausted"


@pytest.mark.parametrize(("facts", "basis", "expected"), [
    (replace(CURRENT, access=False), BASIS, ("stop", "access_denied")),
    (replace(CURRENT, approved=None), BASIS, ("verify", "approval_unavailable")),
    (CURRENT, replace(BASIS, changed=A), ("verify", "basis_changed")),
    (CURRENT, replace(BASIS, terminal=True), ("stop", "terminal")),
    (CURRENT, BASIS, ("verify", "unknown")),
])
def test_existing_risk_before_completion_after_authority(facts, basis, expected):
    rules = start()
    reserved = rules.decide(CURRENT, BASIS, GAPS, work=WORK)
    unknown = replace(rules, ledger=reserved.ledger).receipt(REF, "unknown")
    rules = replace(rules, ledger=unknown.ledger)
    result = rules.decide(facts, basis, DONE, work=WORK, reviewed=frozenset({REF}))
    assert (result.decision.action, result.decision.reason) == expected
    assert result.ledger == rules.ledger
    assert rules.receipt(REF, "late").ledger.budget.layers["operation"].settled == {"requests": 1}


@pytest.mark.parametrize(("work", "basis", "feedback", "expected"), [
    (None, BASIS, GAPS, ("finish", "unresolved")),
    (WORK, BASIS, replace(GAPS, host_terminal=True), ("stop", "terminal")),
    (replace(WORK, ref=replace(REF, scope=ALL)), BASIS, GAPS, ("stop", "unauthorized_scope")),
    (replace(WORK, ref=replace(REF, owner="other")), BASIS, GAPS, ("stop", "owner_mismatch")),
    (WORK, replace(BASIS, model=None), DONE, ("finish", "goal_met")),
    (WORK, replace(BASIS, model=None), GAPS, ("verify", "model_unavailable")),
    (WORK, BASIS, ae.ExecutionFeedback(A), ("stop", "scope_complete")),
])
def test_completion_and_scoped_direction_before_model(work, basis, feedback, expected):
    rules = start()
    result = rules.decide(CURRENT, basis, feedback, work=work)
    assert (result.decision.action, result.decision.reason) == expected
    if work is None:
        assert result.decision.outcome.pending == A
        assert result.decision.outcome.feedback.gaps == GAPS.gaps
    assert result.ledger == rules.ledger


def test_local_stagnation_dependency_and_human_protection():
    a = ae.Problem("g", "a", "1", "coverage", "v")
    b = replace(a, object_ref="b")
    c = replace(a, object_ref="c", dependencies=A)
    exploration = ae.Exploration().observe("scan", (ae.Query(a),)).observe("scan", (ae.Query(a),))
    rules = replace(start(), exploration=exploration)
    feedback = ae.ExecutionFeedback(frozenset(), findings=(ae.Finding(a, "diagnosis"),))

    def propose(problem, **options):
        scope = frozenset({problem.object_ref})
        return rules.decide(replace(CURRENT, scope=scope), BASIS, feedback,
                            work=ae.WorkRequest(replace(REF, scope=scope)), problem=problem, **options)

    assert propose(a, alternative=True).decision.reason == "no_progress"
    assert rules.decide(CURRENT, BASIS, feedback, work=WORK).decision.reason == "no_progress"
    assert propose(b).decision.action == "continue"
    assert propose(c).decision.reason == "dependency_pending"
    question = ae.HumanQuestion(a, "choose", True)
    waiting = propose(a, question=question)
    assert waiting.decision.action == "wait" and waiting.condition == "choose"
    assert waiting.ledger == rules.ledger
    evidence = ae.Finding(a, "counterevidence", "line1")
    retry = propose(a, evidence=evidence)
    assert retry.decision.action == "continue"
    assert retry.exploration.stop_reason(a) is None
    answered = ae.check_human(replace(rules.accepted, progress=waiting.decision.progress), CURRENT,
                              BASIS, question, ae.HumanAnswer(a, "answer", "first"))
    rules = replace(rules, exploration=replace(exploration, progress=answered.decision.progress))
    assert propose(a, evidence=evidence).decision.reason == "decision_protected"
    assert propose(b).decision.action == "continue"


def test_task_uses_current_claim_and_fixed_policy_even_with_larger_ledger():
    context = replace(CONTEXT, carrier="task", claim_id="new")
    accepted = ae.admit(context, ae.ExecutionPolicy(1, 0, 0))
    layer = ae.BudgetLayer({"requests": 4, "tools": 2}, settled={"requests": 1})
    ledger = ae.CallLedger(ae.ExecutionBudget({"task": layer, "operation": layer}))
    rules = ae.ExecutionRules(accepted, ledger)
    facts = replace(CURRENT, current_claim="new")
    assert rules.decide(facts, BASIS, GAPS, work=WORK).decision.reason == "claim_expired"
    current = replace(WORK, ref=replace(REF, owner="new"))
    assert rules.decide(facts, BASIS, GAPS, work=current).decision.reason == "exhausted"
    assert rules.check({"requests": 1}).reason == "exhausted"


def test_agent_receives_only_a_scoped_reply_to_the_business_request():
    rules = start()
    def apply(work):
        nonlocal rules
        result = rules.decide(CURRENT, BASIS, GAPS, work=work)
        rules = replace(rules, ledger=result.ledger, exploration=result.exploration)
        return result

    def receive(ref):
        nonlocal rules
        result = rules.receipt(ref, "success")
        rules = replace(rules, ledger=result.ledger)
        return result

    control = ae.ExecutionControl(lambda required: rules.check(required), apply, receive)
    assert control.check({"requests": 1}) == "allow"
    assert control.decide(WORK) == ae.DispatchDecision("continue", "reserved", A)
    assert control.decide(WORK).action == "verify"
    assert control.receipt(REF) == "success"
    assert control.check({"requests": 1}) == "exhausted"
    assert control.decide(WORK).reason == "received"


def test_local_review_without_direction_and_deferred_wait():
    rules = start()
    local = rules.decide(CURRENT, BASIS, replace(GAPS, local=True))
    assert (local.decision.action, local.decision.reason) == ("verify", "review_goal")
    problem = ae.Problem("g", "a", "1", "coverage", "v")
    progress = ae.ExecutionProgress(unresolved=frozenset({problem}),
                                    answers=frozenset({ae.HumanAnswer(problem, "defer")}))
    rules = replace(rules, exploration=ae.Exploration(progress))
    waiting = rules.decide(CURRENT, BASIS, GAPS, question=ae.HumanQuestion(problem, "decide", True))
    assert waiting.decision.action == "wait" and waiting.condition == "decide"


def test_dependencies_cannot_be_skipped_by_omitting_problem():
    problem = ae.Problem("g", "a", "1", "coverage", "v", frozenset("b"))
    feedback = replace(GAPS, findings=(ae.Finding(problem, "diagnosis"),))
    rules = start()
    assert rules.decide(CURRENT, BASIS, feedback, work=WORK).decision.reason == "dependency_pending"
    released = replace(feedback, findings=(*feedback.findings, ae.Finding(problem, "dependency_released", "b")))
    assert rules.decide(CURRENT, BASIS, released, work=WORK).decision.action == "continue"


def test_effect_needs_edit_before_stagnation_and_cap():
    rules = start()
    rules = replace(rules, exploration=ae.Exploration(stopped={"a": "no_progress"}))
    effect = ae.WorkRequest(replace(REF, kind="tool"), tool_value="effect")
    result = rules.decide(replace(CURRENT, edit=False), BASIS, GAPS, work=effect)
    assert result.decision.reason == "edit_denied"


def test_unresumable_question_without_work_finishes_with_gap():
    problem = ae.Problem("g", "a", "1", "coverage", "v")
    feedback = replace(GAPS, findings=(ae.Finding(problem, "diagnosis"),))
    result = start().decide(CURRENT, BASIS, feedback, question=ae.HumanQuestion(problem, "choose", False))
    assert result.decision.action == "finish"
    assert result.decision.outcome.pending == A


def test_out_of_scope_feedback_cannot_unlock_work():
    problem = ae.Problem("g", "outside", "1", "coverage", "v")
    feedback = replace(GAPS, findings=(ae.Finding(problem, "diagnosis"),))
    result = start().decide(CURRENT, BASIS, feedback, work=WORK)
    assert result.decision.reason == "unauthorized_scope"
    assert not result.ledger.calls


@pytest.mark.parametrize("event", ["reserved", "unknown", "success"])
def test_local_switch_cannot_finish_over_pending_call(event):
    rules = start()
    held = rules.decide(CURRENT, BASIS, GAPS, work=WORK).ledger
    if event != "reserved":
        held = replace(rules, ledger=held).receipt(REF, event).ledger
    result = replace(rules, ledger=held).decide(replace(CURRENT, scope=frozenset("b")), BASIS, DONE)
    assert result.decision.scope == A
    assert result.decision.action == "verify"
    assert result.decision.outcome is None
    assert result.ledger == held


def test_local_switch_cannot_finish_with_deleted_target():
    result = start().decide(CURRENT, replace(BASIS, deleted=frozenset("b")), DONE)
    assert (result.decision.action, result.decision.reason) == ("stop", "target_deleted")
    assert result.decision.outcome is None


def test_partial_delivery_excludes_deleted_target_outside_current_action():
    report = replace(GAPS, deliverable=frozenset("bc"))
    result = start().decide(CURRENT, replace(BASIS, deleted=frozenset("b")), report)
    assert (result.decision.action, result.decision.reason) == ("stop", "target_deleted")
    assert result.decision.scope == {"b"} and result.decision.outcome is None


@pytest.mark.parametrize("host", [False, True])
@pytest.mark.parametrize(("changes", "reason"), [
    ({"principal": USER.model_copy(update={"user": USER.user.model_copy(update={"user_id": "other"})})},
     "identity_denied"),
    ({"principal": USER.model_copy(update={"membership": USER.membership.model_copy(update={"tenant_id": "other"})})},
     "tenant_denied"),
    ({"current_claim": "expired"}, "claim_expired"),
    ({"scope": frozenset("d")}, "unauthorized_scope"),
])
def test_task_refuses_stale_application_without_reservation(host, changes, reason):
    rules = start()
    task = replace(CONTEXT, carrier="task", claim_id="batch")
    accepted = ae.admit(task, rules.accepted.policy, budget=rules.ledger.budget)
    rules = ae.ExecutionRules(accepted, rules.ledger)
    facts = replace(replace(CURRENT, current_claim="batch"), **changes)
    work = replace(WORK, ref=replace(REF, owner="batch"))
    for _ in range(2):
        assert rules.check({"requests": 1}).reason == "allow"
        result = (rules.decide(facts, BASIS, GAPS, work=work) if host else
                  ae.reserve_work(accepted, rules.ledger, facts, work))
        assert (result.decision.action, result.decision.reason) == ("stop", reason)
        assert result.ledger == rules.ledger and not result.ledger.calls


def test_turn_request_grant_does_not_reopen_stopped_work():
    layer = ae.BudgetLayer({"requests": 1, "tools": 0}, settled={"requests": 1},
                           extendable=frozenset({"requests"}))
    budget = ae.ExecutionBudget({"task": layer, "operation": layer})
    turn = ae.admit(CONTEXT, ae.ExecutionPolicy(2, 0, 0), budget=budget)
    operation = ae.Operation(ae.operation_key(CONTEXT, "reply"), "op", layer)
    problem = ae.Problem("g", "a", "1", "coverage", "v")
    query = ae.Query(problem)
    stopped = ae.Exploration().observe("scan", (query,)).observe("scan", (query,))
    grant = ae.BudgetApproval("turn", "op", ("turn", "t"), "requests", 1,
                              verified=True, approved=True, current=True)
    need = {"requests": 1}
    local = ae.extend_budget(operation, turn, grant, need)
    assert local.reason == "extended" and local.capacity.reason == "exhausted"
    assert local.capacity.checks["operation", "requests"].remaining == 0
    total = replace(grant, approval_id="total", carrier=None)
    both = ae.extend_budget(local.operation, turn, total, need)
    assert both.reason == "extended" and both.capacity.reason == "allow"
    replay = ae.extend_budget(both.operation, turn, grant, need)
    assert replay.reason == "replayed" and replay.operation == both.operation
    for level in ("task", "operation"):
        check = replay.capacity.checks[level, "requests"]
        assert (check.limit, check.settled, check.remaining) == (2, 1, 1)
        assert replay.capacity.budget.layers[level].limits["tools"] == 0
    rules = ae.ExecutionRules(replay.work, replay.operation.ledger(turn), stopped)
    assert rules.decide(CURRENT, BASIS, GAPS, work=WORK, problem=problem).decision.reason == "no_progress"
    assert rules.decide(replace(CURRENT, access=False), BASIS, GAPS, work=WORK).decision.reason == "access_denied"
    assert rules.decide(CURRENT, replace(BASIS, changed=A), GAPS, work=WORK).decision.reason == "basis_changed"
