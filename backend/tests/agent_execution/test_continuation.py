"""V1-18 同一份可信进展下的接续选择。"""

from dataclasses import replace

import pytest

from app import agent_execution as ae
from app.core.identity import Principal


AUTHOR = Principal(user=dict(user_id="u", display_name="作者"),
                   membership=dict(tenant_id="t", is_tenant_admin=False))
A = frozenset({"甲"})
B = frozenset({"乙"})
OLD = ae.ExecutionContext(AUTHOR, "task", "first", "op", "校对", A | B, "v1", A | B,
                          claim_id="owner")
NEXT = replace(OLD, carrier_id="second")
CURRENT = ae.Eligibility(principal=AUTHOR, operation_id="op", scope=A | B,
                         access=True, approved=True, current_claim="owner")
BASIS = ae.BasisCheck(version_current=True, references_current=True)
ISSUE = ae.Problem("校对", "乙", "首行", "身份", "v1")
RESULT = ae.Finding(replace(ISSUE, object_ref="甲", dependencies=frozenset({"原稿"})),
                    "verified_result", "已核对")


def start(status="saved"):
    layer = ae.BudgetLayer({"requests": 3}, extendable=frozenset({"requests"}),
                           hard={"requests": 5})
    work = ae.admit(OLD, ae.ExecutionPolicy(3, 1, 1))
    op = ae.Operation(ae.operation_key(OLD, "首轮"), "op", layer)
    call = ae.CallRef("model1", "owner", "model", B)
    reserved = op.record(work, call, "reserve", eligibility=replace(CURRENT, scope=B),
                         assignment=ae.Assignment.main(work, "main", frozenset()))
    called = reserved.operation.record(work, call, status)
    grant = ae.BudgetApproval("more", "op", None, "requests", 1, True, True, True)
    op = ae.extend_budget(called.operation, work, grant, {"requests": 1}).operation
    history = ae.Exploration().observe("校对", (ae.Query(RESULT.problem, (RESULT,)),))
    for _ in range(2):
        history = history.observe("校对", (ae.Query(ISSUE),), alternatives=frozenset({ISSUE}))
    return ae.ExecutionCheckpoint(replace(work, progress=history.progress), op.ledger(work),
                                  history, pending_responses=frozenset(), completed=A), op


def finish(point):
    return replace(point, accepted=ae.verify(point.accepted, ae.ExecutionFeedback(
        A, findings=(ae.Finding(RESULT.problem, "resolved"),), host_terminal=True, agent_ended=True,
    )))


@pytest.mark.parametrize("event", ["refresh", "double_click", "resubmit", "lookup"])
def test_lookup_never_reissues_admission(event):
    point, op = start()
    result = ae.continue_work(event, point, op, CURRENT, BASIS, target=NEXT)
    assert result.decision.action == "lookup"
    assert result.decision.context == OLD
    assert result.operation == op


def test_resume_only_live_work_and_retry_preserves_terminal_and_limits():
    point, op = start()
    active = ae.continue_work("resume", point, op, CURRENT, BASIS)
    assert (active.decision.context, active.decision.scope) == (OLD, B)
    ended = finish(point)
    assert ae.continue_work("resume", ended, op, CURRENT, BASIS).decision.reason == "terminal"
    linked = ae.continue_work("retry", ended, op, CURRENT, BASIS, target=NEXT)
    assert linked.original.accepted == ended.accepted
    assert not linked.original.accepted.outcome.goal_met
    assert linked.decision.context == NEXT and linked.decision.action == "continue"
    assert linked.completed == A and linked.decision.scope == B
    assert linked.operation.total.settled["requests"] == 1
    assert linked.operation.total.increments == {"requests": 1}
    assert linked.exploration.stop_reason(ISSUE, alternative=True) == "no_progress"
    assert RESULT in linked.decision.progress.facts
    for target in (OLD, replace(NEXT, basis="v2"), replace(NEXT, operation_id="other")):
        assert ae.continue_work("retry", ended, op, CURRENT, BASIS, target=target).decision.action == "reject"


def test_changed_dependencies_require_review_and_keep_unaffected_stops():
    point, op = start()
    target = replace(NEXT, basis="v2")
    basis = replace(BASIS, changed=frozenset({"原稿"}))
    ended = finish(point)
    linked = ae.continue_work("revise", ended, op, CURRENT, basis, target=target)
    assert linked.decision.reason == "basis_changed" and linked.decision.scope == A
    assert not linked.completed and not linked.decision.progress.facts
    assert linked.operation == op and linked.original.accepted.outcome.completed == A
    assert linked.exploration.stop_reason(replace(ISSUE, basis="v2"), alternative=True) == "no_progress"
    denied = ae.continue_work("revise", ended, op, replace(CURRENT, approved=False), basis,
                              target=target)
    assert denied.decision.reason == "approval_denied"
    retained = ae.continue_work("revise", ended, op, CURRENT, replace(BASIS, changed=B), target=target)
    assert retained.completed == A
    assert replace(RESULT, problem=replace(RESULT.problem, basis="v2")) in retained.decision.progress.facts


NEW = replace(NEXT, operation_id="fresh")
FRESH = replace(CURRENT, operation_id="fresh")


def test_only_explicit_distinct_authorization_opens_an_independent_budget():
    point, op = start()
    for intent in (None, "", "首轮", True):
        result = ae.continue_work("reanalyze", finish(point), op, FRESH, BASIS, target=NEW,
                                  authorized_intent=intent)
        assert result.decision.action == "reject" and result.operation == op
    result = ae.continue_work("reanalyze", finish(point), op, FRESH, BASIS, target=NEW,
                              authorized_intent="独立复核")
    assert result.operation.key == ae.operation_key(NEW, "独立复核")
    assert result.operation.operation_id == "fresh"
    assert result.operation.total.limits == {"requests": 3}
    assert not result.operation.total.increments and not result.operation.total.settled
    assert not result.exploration.progress.facts and not result.completed
    assert result.original.ledger.budget.layers["operation"].settled["requests"] == 1


@pytest.mark.parametrize("intent,target,current", [
    ("retry", NEXT, CURRENT), ("revise", replace(NEXT, basis="v2"), CURRENT),
    ("reanalyze", NEW, FRESH),
])
@pytest.mark.parametrize("status,expected", [
    ("saved", "verify_response"), ("unknown", "hold"), ("effect", "reconcile"),
])
def test_prior_risk_precedes_new_work(intent, target, current, status, expected):
    point, op = start("unknown" if status == "unknown" else "saved")
    if status == "saved":
        point = replace(point, pending_responses=None)
    if status == "effect":
        point = replace(point, pending_effects=B)
    result = ae.continue_work(intent, finish(point), op, current, BASIS, target=target,
                              authorized_intent="独立复核")
    assert (result.decision.action, result.decision.scope) == (expected, B)
    assert result.operation == op
    if status == "unknown":
        assert result.operation.total.reserved["requests"] == 1


def test_wrong_operation_never_supplies_a_clean_history():
    point, op = start("unknown")
    with pytest.raises(ValueError):
        ae.continue_work("retry", point, replace(op, operation_id="other"), CURRENT, BASIS,
                         target=NEXT)


def test_known_adoption_matches_original_carrier_before_linking():
    point, op = start()
    point = replace(point, pending_effects=B)
    receipt = ae.AdoptionReceipt("op", "task", "first", "乙", "v1", "v2", "written")
    basis = replace(BASIS, changed=B, revision="v2", receipt=receipt)
    result = ae.continue_work("retry", finish(point), op, CURRENT, basis, target=NEXT)
    assert result.decision.reason == "review_goal"
    assert result.adopted == receipt
    assert result.completed == A
    wrong = replace(basis, receipt=replace(receipt, carrier_id="second"))
    other = ae.continue_work("retry", finish(point), op, CURRENT, wrong, target=NEXT)
    assert not other.adopted and other.decision.action != "continue"


def test_linked_admission_passes_history_to_next_application():
    point, op = start()
    linked = ae.continue_work("retry", finish(point), op, CURRENT, BASIS, target=NEXT)
    rules = ae.ExecutionRules(linked.accepted, linked.operation.ledger(linked.accepted),
                              linked.exploration)
    request = ae.WorkRequest(ae.CallRef("model2", "owner", "model", B))
    decision = rules.decide(replace(CURRENT, scope=B), BASIS, ae.ExecutionFeedback(A),
                            work=request, problem=ISSUE, alternative=True).decision
    assert (decision.action, decision.reason) == ("stop", "no_progress")
    assert ae.continue_work("refresh", point, op, CURRENT, BASIS).accepted is None


def test_read_only_delegate_cannot_dispatch_as_read():
    point, op = start()
    work = point.accepted
    main = ae.Assignment.main(work, "main", frozenset(), actions={"read", "dispatch"})
    child = main.delegate("reader", actions={"read"})
    result = op.record(work, ae.CallRef("read", "owner", "model", A), "reserve",
                       action="read", eligibility=replace(CURRENT, scope=A), assignment=child)
    assert result.reason == "action_denied" and result.operation == op


@pytest.mark.parametrize("intent,target", [("retry", NEXT), ("revise", replace(NEXT, basis="v2"))])
def test_linked_work_keeps_task_and_model_constraints(intent, target):
    task = ae.BudgetLayer({"requests": 2, "seconds": 30, "input": 80, "output": 80})
    total = ae.BudgetLayer({"requests": 5, "seconds": 60, "input": 100, "output": 100})
    budget = ae.ExecutionBudget({"task": task, "operation": total}, model={"input": 40, "output": 40})
    accepted = ae.admit(OLD, ae.ExecutionPolicy(3, 1, 1), budget=budget)
    op = ae.Operation(ae.operation_key(OLD, "首轮"), "op", total)
    point = finish(ae.ExecutionCheckpoint(accepted, op.ledger(accepted)))
    linked = ae.continue_work(intent, point, op, CURRENT, BASIS, target=target)
    ledger = linked.operation.ledger(linked.accepted)
    assert ledger.budget.layers["task"].limits == task.limits and ledger.budget.model == budget.model
    ref = ae.CallRef("linked", "owner", "model", B)
    tokens = ae.TokenRequest(41, 0, 0, 0, 0, 0, 0, 10)
    assert ae.record_call(ledger, ref, "reserve", approved=True, tokens=tokens).reason == "exhausted"
    allowed = replace(tokens, instructions=40)
    assert ae.record_call(ledger, ref, "reserve", approved=True, tokens=allowed).reason == "reserved"


def test_rules_checkpoint_keeps_unknown_across_carriers_and_late_settlement():
    accepted = ae.admit(OLD, ae.ExecutionPolicy(3, 1, 1))
    op = ae.Operation(ae.operation_key(OLD, "首轮"), "op", ae.BudgetLayer({"requests": 2}))
    rules = ae.ExecutionRules(accepted, op.ledger(accepted))
    ref = ae.CallRef("first", "owner", "model", B)
    basis = replace(BASIS, model=ae.ModelCheck("m", "m", True))
    current = replace(CURRENT, scope=B)
    result = rules.decide(current, basis, ae.ExecutionFeedback(frozenset()), work=ae.WorkRequest(ref))
    unknown = replace(rules, ledger=result.ledger).receipt(ref, "unknown")
    point = ae.ExecutionCheckpoint(accepted, unknown.ledger)
    held = ae.continue_work("resume", point, op, current, basis)
    assert held.decision.reason == "unknown"
    resumed = ae.continue_work("resume", point, op, replace(CURRENT, scope=A), basis)
    assert resumed.decision.action == "continue"
    assert resumed.operation.ledger(resumed.accepted).calls["first"].status == "unknown"
    assert resumed.operation == held.operation == op.apply(accepted, unknown.ledger)
    other = ae.admit(NEXT, accepted.policy)
    second = replace(ref, call_id="second", scope=A)
    next_rules = ae.ExecutionRules(other, resumed.operation.ledger(other))
    duplicate = next_rules.decide(current, basis, ae.ExecutionFeedback(A),
                                  work=ae.WorkRequest(replace(ref, call_id="repeat")))
    assert duplicate.decision.action != "continue"
    safe = next_rules.decide(replace(CURRENT, scope=A), basis, ae.ExecutionFeedback(B),
                             work=ae.WorkRequest(second))
    updated = resumed.operation.apply(other, safe.ledger)
    assert updated.total.reserved == {"requests": 2}
    late = updated.record(accepted, ref, "late").operation
    assert late.total.reserved == {"requests": 1} and late.total.settled == {"requests": 1}
    with pytest.raises(ValueError):
        late.apply(accepted, unknown.ledger)
    latest = ae.continue_work("resume", point, late, current, basis)
    assert latest.operation == late and latest.decision.action == "continue"


def test_stale_checkpoint_cannot_drop_uncommitted_unknown_or_spend_new_grant():
    accepted = ae.admit(OLD, ae.ExecutionPolicy(3, 1, 1))
    layer = ae.BudgetLayer({"requests": 2}, extendable=frozenset({"requests"}))
    op = ae.Operation(ae.operation_key(OLD, "首轮"), "op", layer)
    ref = ae.CallRef("new", "owner", "model", A)
    reserved = op.record(accepted, ref, "reserve", assignment=ae.Assignment.main(accepted, "x", frozenset()),
                         eligibility=replace(CURRENT, scope=A)).operation
    unknown = ae.ExecutionRules(accepted, reserved.ledger(accepted)).receipt(ref, "unknown")
    grant = ae.BudgetApproval("more", "op", None, "requests", 1, True, True, True)
    updated = ae.extend_budget(reserved, accepted, grant, {"requests": 1}).operation
    point = ae.ExecutionCheckpoint(accepted, unknown.ledger)
    result = ae.continue_work("resume", point, updated, CURRENT, BASIS)
    assert result.operation == updated and result.decision.action == "verify"
    assert result.decision.reason == "ledger_conflict"


def test_checkpoint_plan_is_not_lost_after_another_carrier_reserves():
    op = ae.Operation(ae.operation_key(OLD, "首轮"), "op", ae.BudgetLayer({"requests": 2}))
    first, second = (ae.admit(ctx, ae.ExecutionPolicy(2, 1, 1)) for ctx in (OLD, NEXT))
    ledger = op.ledger(first)
    plan = {"review": ae.NecessaryStep({"requests": 1}, kind="review")}
    point = ae.ExecutionCheckpoint(first, replace(ledger, budget=ae.plan_budget(ledger.budget, plan).budget))
    updated = op.record(second, ae.CallRef("other", "owner", "model", B), "reserve",
                        eligibility=replace(CURRENT, scope=B),
                        assignment=ae.Assignment.main(second, "main", frozenset())).operation
    result = ae.continue_work("resume", point, updated, CURRENT, BASIS)
    assert result.decision.reason == "ledger_conflict" and result.operation == updated
    assert result.original.ledger.budget.plan == plan


@pytest.mark.parametrize("event,reason", [("sent", "saved"), ("unsent", "ledger_conflict")])
def test_saved_checkpoint_reconciles_sent_but_conflicts_with_unsent(event, reason):
    point, op = start("reserve")
    ref = point.ledger.calls["model1"].ref
    saved = ae.ExecutionRules(point.accepted, point.ledger).receipt(ref, "saved")
    point = replace(point, ledger=saved.ledger, pending_responses=None)
    updated = op.record(point.accepted, ref, event).operation
    result = ae.continue_work("resume", point, updated, CURRENT, BASIS)
    assert result.decision.reason == reason
    assert result.original.ledger.calls[ref.call_id].status == "saved"
    if event == "sent":
        assert result.decision.action == "verify_response"
        assert result.operation.total.settled == {"requests": 1}
        assert result.operation.ledger(point.accepted).calls[ref.call_id].status == "saved"
    else:
        assert result.decision.action == "verify" and result.operation == updated


def test_newly_saved_response_is_not_hidden_by_old_review_list():
    point, op = start("sent")
    ref = point.ledger.calls["model1"].ref
    updated = op.record(point.accepted, ref, "saved").operation
    result = ae.continue_work("resume", point, updated, CURRENT, BASIS)
    assert result.decision.action == "verify_response"
    reviewed = replace(point, ledger=updated.ledger(point.accepted))
    assert ae.continue_work("resume", reviewed, updated, CURRENT, BASIS).decision.action == "continue"


def test_checkpoint_settles_delegated_receipt_on_the_original_quota():
    accepted = ae.admit(OLD, ae.ExecutionPolicy(3, 1, 1))
    op = ae.Operation(ae.operation_key(OLD, "首轮"), "op", ae.BudgetLayer({"requests": 3}))
    child = ae.Assignment.main(accepted, "main", frozenset()).delegate("child", limits={"requests": 1})
    ref = ae.CallRef("child-call", "owner", "model", B)
    op = op.record(accepted, ref, "reserve", assignment=child, eligibility=replace(CURRENT, scope=B)).operation
    saved = ae.ExecutionRules(accepted, op.ledger(accepted)).receipt(ref, "saved")
    point = ae.ExecutionCheckpoint(accepted, saved.ledger)
    result = ae.continue_work("resume", point, op, CURRENT, BASIS)
    assert result.decision.action == "verify_response"
    quota = result.operation.quotas[(("task", "first"), child.path)]
    assert quota.settled["requests"] == 1 and quota.reserved["requests"] == 0
    assert result.operation.total.settled == {"requests": 1}


def test_checkpoint_generated_before_apply_recognizes_later_saved_response():
    accepted = ae.admit(OLD, ae.ExecutionPolicy(3, 1, 1))
    op = ae.Operation(ae.operation_key(OLD, "首轮"), "op", ae.BudgetLayer({"requests": 3}))
    ref = ae.CallRef("call", "owner", "model", B)
    reserved = ae.record_call(op.ledger(accepted), ref, "reserve", approved=True)
    point = ae.ExecutionCheckpoint(accepted, reserved.ledger, pending_responses=frozenset())
    updated = op.apply(accepted, reserved.ledger).record(accepted, ref, "saved").operation
    result = ae.continue_work("resume", point, updated, CURRENT, BASIS)
    assert result.decision.action == "verify_response" and result.operation == updated


def test_local_revision_never_relabels_invalidated_result():
    point, op = start()
    ended = finish(point)
    linked = ae.continue_work("revise", ended, op, replace(CURRENT, scope=B),
                              replace(BASIS, changed=A), target=replace(NEXT, basis="v2"))
    assert linked.decision.action == "continue" and linked.decision.scope == B
    assert not linked.completed
    assert not any(f.kind == "verified_result" for f in linked.decision.progress.facts)
    assert ended.accepted.outcome.completed == A


def test_own_adoption_still_invalidates_dependent_result():
    point, op = start()
    ended = finish(point)
    dependent = replace(RESULT, problem=replace(RESULT.problem, dependencies=B))
    progress = replace(ended.accepted.progress, facts=frozenset({dependent}))
    ended = replace(ended, accepted=replace(ended.accepted, progress=progress), pending_effects=B)
    receipt = ae.AdoptionReceipt("op", "task", "first", "乙", "v1", "v2", "written")
    basis = replace(BASIS, changed=B, revision="v2", receipt=receipt)
    linked = ae.continue_work("retry", ended, op, CURRENT, basis, target=NEXT)
    assert linked.adopted == receipt
    assert (linked.decision.reason, linked.decision.scope) == ("basis_changed", A)
    assert not linked.completed and dependent not in linked.decision.progress.facts


def test_linked_carrier_cannot_finish_over_original_unknown():
    point, op = start("unknown")
    other = ae.admit(NEXT, point.accepted.policy)
    rules = ae.ExecutionRules(other, op.ledger(other))
    result = rules.decide(replace(CURRENT, scope=A), BASIS, ae.ExecutionFeedback(A | B))
    assert (result.decision.action, result.decision.reason) == ("verify", "unknown")
    assert result.decision.outcome is None


@pytest.mark.parametrize("status", ["unknown", "saved"])
def test_independent_analysis_checks_original_calls_even_on_adopted_scope(status):
    point, op = start(status)
    ended = replace(finish(point), pending_effects=B)
    receipt = ae.AdoptionReceipt("op", "task", "first", "乙", "v1", "v2", "written")
    basis = replace(BASIS, changed=B, revision="v2", receipt=receipt)
    linked = ae.continue_work("reanalyze", ended, op, FRESH, basis, target=replace(NEW, basis="v2"),
                              authorized_intent="另做一次独立复核")
    if status == "unknown":
        assert linked.decision.action == "hold" and linked.decision.scope == B
        assert linked.accepted is None and linked.operation == op
    else:
        assert linked.decision.action == "continue" and linked.decision.scope == A | B
        assert linked.adopted == receipt and not linked.completed
