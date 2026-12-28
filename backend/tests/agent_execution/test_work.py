"""V1-05、V1-13 末次可交付工作与收尾。"""

from dataclasses import replace

import pytest

from app import agent_execution as ae
from app.core.identity import Principal


WRITER = Principal(
    user={"user_id": "writer", "display_name": "创作者"},
    membership={"tenant_id": "studio", "is_tenant_admin": False},
)
SCOPE = frozenset({"a"})
CONTEXT = ae.ExecutionContext(
    WRITER, "turn", "turn1", "op", "校对", SCOPE, "rev1", SCOPE, supports_tools=True,
)
CURRENT = ae.Eligibility(
    principal=WRITER, operation_id="op", scope=SCOPE, access=True, approved=True, edit=True,
)
MODEL = ae.CallRef("last", "turn1", "model")


def start(plan=None, tools=1):
    layer = ae.BudgetLayer({"requests": 1, "tools": tools})
    budget = ae.ExecutionBudget({"task": layer, "operation": layer})
    accepted = ae.admit(CONTEXT, ae.ExecutionPolicy(1, tools, 0), budget=budget, plan=plan)
    return accepted, ae.CallLedger(accepted.capacity.budget)


def test_last_request_protects_required_review():
    work = ae.WorkRequest(MODEL)
    allowed = ae.reserve_work(*start(), CURRENT, work)
    assert allowed.decision.action == "continue"
    assert allowed.ledger.calls["last"].reserved == {"requests": 1}
    accepted, ledger = start({"review": ae.NecessaryStep({"requests": 1}, "review")})
    blocked = ae.reserve_work(accepted, ledger, CURRENT, work)
    assert blocked.decision.reason == "protected"
    assert blocked.decision.capacity.checks["task", "requests"].gap == 1
    assert blocked.ledger == ledger
    review = ae.reserve_work(accepted, ledger, CURRENT, replace(work, step="review"))
    assert review.decision.action == "continue"
    assert not review.ledger.budget.plan


def received(tools=1):
    accepted, ledger = start(tools=tools)
    last = ae.reserve_work(accepted, ledger, CURRENT, ae.WorkRequest(MODEL))
    return accepted, ae.record_call(last.ledger, MODEL, "success").ledger


@pytest.mark.parametrize(("value", "facts", "tools", "reason"), [
    ("candidate", CURRENT, 1, "reserved"),
    ("effect", CURRENT, 1, "reserved"),
    ("evidence", CURRENT, 1, "reserved"),
    ("inference", CURRENT, 1, "no_followup"),
    ("effect", replace(CURRENT, edit=False), 1, "edit_denied"),
    ("candidate", replace(CURRENT, approved=False), 1, "approval_denied"),
    ("evidence", CURRENT, 0, "exhausted"),
    (None, CURRENT, 1, "unknown_tool_value"),
])
def test_tool_after_final_response(value, facts, tools, reason):
    accepted, ledger = received(tools)
    tool = ae.WorkRequest(ae.CallRef("tool", "turn1", "tool"), tool_value=value)
    result = ae.reserve_work(accepted, ledger, facts, tool)
    assert result.decision.reason == reason
    if reason == "reserved":
        assert result.decision.action == "continue"
        assert result.ledger.calls["tool"].reserved == {"tools": 1}
    else:
        assert result.decision.action == "stop"
        assert result.ledger == ledger


def test_verify_received_before_request_and_keep_safety_actions_at_zero():
    accepted, ledger = received()
    another = ae.WorkRequest(ae.CallRef("announce", "turn1", "model"))
    pending = ae.reserve_work(accepted, ledger, CURRENT, another, pending=MODEL)
    assert (pending.decision.action, pending.decision.reason) == ("verify", "received")
    assert pending.ledger == ledger
    assert pending.decision.outcome is None
    finished = ae.verify(accepted, ae.ExecutionFeedback(SCOPE))
    assert finished.outcome.goal_met
    assert ae.reserve_work(finished, ledger, CURRENT, another).decision == finished
    revoked = replace(CURRENT, access=False)
    for action in ("settle_usage", "verify_effect"):
        assert ae.check_eligibility(accepted, action, revoked).action == "reconcile"
    assert ae.reserve_work(accepted, ledger, revoked, another, pending=MODEL).decision.reason == "access_denied"
    unmatched = ae.reserve_work(accepted, ledger, CURRENT, another, pending=another.ref)
    assert unmatched.decision.reason == "unmatched"
    assert unmatched.ledger == ledger


def test_local_submission_requires_whole_goal_review_even_after_last_response():
    accepted, ledger = received()
    another = ae.WorkRequest(ae.CallRef("announce", "turn1", "model"))
    pending = ae.reserve_work(accepted, ledger, CURRENT, another, pending=MODEL)
    local = ae.verify(pending.decision, ae.ExecutionFeedback(SCOPE, local=True))
    assert (local.action, local.reason, local.outcome) == ("request", "local_verified", None)
    done = ae.verify(local, ae.ExecutionFeedback(frozenset(), retained=SCOPE))
    assert done.outcome.goal_met
    assert done.outcome.completed == SCOPE
    assert not done.outcome.adopted
    assert ae.reserve_work(done, pending.ledger, CURRENT, another).ledger == ledger


def test_empty_and_unchanged_require_complete_verification():
    accepted, _ = start()
    empty = ae.ExecutionFeedback(SCOPE, empty=SCOPE)
    assert not ae.verify(accepted, empty).outcome.goal_met
    allowed = ae.admit(CONTEXT, replace(accepted.policy, allow_empty=True))
    for report in (empty, ae.ExecutionFeedback(SCOPE, unchanged=SCOPE)):
        assert ae.verify(allowed, report).outcome.goal_met
        assert not ae.verify(allowed, replace(report, verified=frozenset())).outcome.goal_met
    assert ae.verify(allowed, replace(empty, retained=frozenset({"b"}))).action == "reject"


BOTH = SCOPE | {"b"}
PAIR = ae.admit(replace(CONTEXT, scope=BOTH, authorized_scope=BOTH), ae.ExecutionPolicy(1, 0, 0))


def test_partial_delivery_keeps_required_review_and_limit_after_agent_and_host_end():
    gap = ae.GoalGap("b", "review_required", "source-2", "review", "exhausted")
    report = ae.ExecutionFeedback(
        frozenset({"b"}), retained=SCOPE, deliverable=BOTH, gaps=(gap,),
        agent_ended=True, host_terminal=True,
    )
    partial = ae.verify(PAIR, report)
    assert (partial.action, partial.reason, partial.scope) == ("finish", "unresolved", {"b"})
    outcome = partial.outcome
    assert not outcome.goal_met
    assert outcome.feedback.agent_ended and outcome.feedback.host_terminal
    assert outcome.feedback.gaps == (gap,)
    assert outcome.verified == BOTH
    assert outcome.completed == outcome.deliverable == SCOPE
    assert outcome.pending == {"b"}
    assert not outcome.adopted
    assert ae.verify(PAIR, replace(report, gaps=())).outcome.goal_met
    assert ae.verify(PAIR, replace(report, gaps=(), verified=frozenset())).scope == {"b"}
    assert ae.verify(PAIR, replace(report, gaps=(replace(gap, scope="c"),))).action == "reject"


def test_only_matching_business_receipts_report_adoption():
    receipt = ae.AdoptionReceipt("op", "turn", "turn1", "a", "rev1", "rev2", "receipt")
    report = ae.ExecutionFeedback(BOTH, receipts=(receipt,))
    assert ae.verify(PAIR, report).outcome.adopted == SCOPE
    for invalid in (replace(receipt, operation_id="other"), replace(receipt, receipt_id="")):
        assert not ae.verify(PAIR, replace(report, receipts=(invalid,))).outcome.adopted
    outside = replace(receipt, scope="outside")
    assert ae.verify(PAIR, replace(report, receipts=(outside,))).action == "reject"


@pytest.mark.parametrize(("edit", "changes", "reason"), [
    (False, {}, "edit_denied"),
    (True, {"changed": SCOPE}, "basis_changed"),
    (True, {"human_edits": SCOPE}, "human_edit"),
])
def test_preview_does_not_authorize_writes(edit, changes, reason):
    preview = ae.verify(PAIR, ae.ExecutionFeedback(BOTH, deliverable=BOTH))
    assert preview.outcome.goal_met and not preview.outcome.adopted
    latest = ae.BasisCheck(version_current=True, references_current=True, **changes)
    admission = replace(PAIR, progress=preview.progress)
    blocked = ae.check_basis(admission, "write", replace(CURRENT, edit=edit), latest)
    assert (blocked.decision.reason, blocked.decision.scope) == (reason, SCOPE)
    other = replace(CURRENT, scope=frozenset({"b"}))
    assert ae.check_basis(admission, "write", other, latest).decision.action == "continue"
    assert not preview.outcome.adopted


def test_zero_requests_retains_verified_part_and_gap_on_last_response():
    layer = ae.BudgetLayer({"requests": 1})
    budget = ae.ExecutionBudget({"operation": layer, "task": layer})
    accepted = ae.admit(PAIR.context, PAIR.policy, budget=budget)
    current = replace(CURRENT, scope=BOTH)
    last = ae.reserve_work(accepted, ae.CallLedger(budget), current, ae.WorkRequest(MODEL))
    ledger = ae.record_call(last.ledger, MODEL, "success").ledger
    another = ae.WorkRequest(ae.CallRef("review", "turn1", "model"))
    limit = ae.reserve_work(accepted, ledger, current, another)
    assert limit.decision.reason == "exhausted"
    received_work = ae.reserve_work(accepted, ledger, current, another, pending=MODEL)
    gap = ae.GoalGap("b", "unknown", "source", "review", limit.decision.reason)
    partial = ae.verify(received_work.decision, ae.ExecutionFeedback(
        SCOPE, deliverable=SCOPE, gaps=(gap,),
    ))
    assert partial.outcome.pending == {"b"}
    assert partial.outcome.feedback.gaps == (gap,)
    assert partial.outcome.deliverable == SCOPE
    assert partial.capacity.budget == ledger.budget


@pytest.mark.parametrize("ref,reason", [
    (replace(MODEL, scope=frozenset({"outside"})), "unauthorized_scope"),
    (replace(MODEL, owner="other"), "owner_mismatch"),
])
def test_direct_reservation_checks_call_identity(ref, reason):
    accepted, ledger = start()
    result = ae.reserve_work(accepted, ledger, CURRENT, ae.WorkRequest(ref))
    assert (result.decision.action, result.decision.reason) == ("stop", reason)
    assert result.ledger == ledger


@pytest.mark.parametrize("resource", ["input", "output"])
def test_inference_only_tool_requires_remaining_tokens(resource):
    accepted, ledger = start()
    layer = ae.BudgetLayer({"requests": 1, "tools": 1, "input": 5, "output": 5}, settled={resource: 5})
    ledger = ae.CallLedger(ae.ExecutionBudget({"task": layer, "operation": layer}))
    tool = ae.WorkRequest(ae.CallRef("query", "turn1", "tool", SCOPE), tool_value="inference")
    result = ae.reserve_work(accepted, ledger, CURRENT, tool)
    assert (result.decision.action, result.decision.reason) == ("stop", "no_followup")
    assert result.ledger == ledger
    assert ae.reserve_work(accepted, ledger, CURRENT, replace(tool, tool_value="evidence")).decision.action == "continue"


def test_last_response_with_model_output_limit_and_no_token_budget():
    """V1-06 单次输出能力不代表已声明累计 Token 额度。"""
    accepted, ledger = received()
    ledger = replace(ledger, budget=replace(ledger.budget, model={"output": 100}))
    tool = ae.WorkRequest(ae.CallRef("query", "turn1", "tool", SCOPE), tool_value="inference")
    result = ae.reserve_work(accepted, ledger, CURRENT, tool)
    assert (result.decision.action, result.decision.reason) == ("stop", "no_followup")
    assert result.ledger == ledger


@pytest.mark.parametrize("result", ["empty", "unchanged"])
def test_fixing_one_item_keeps_it_deliverable_when_another_regresses(result):
    missing = ae.Problem("校对", "a", "15:17", "缺端", "rev1")
    owner = replace(missing, object_ref="b", nature="所属")
    allowed = ae.admit(PAIR.context, replace(PAIR.policy, allow_empty=True))
    previous = ae.verify(allowed, ae.ExecutionFeedback(
        frozenset({"b"}), local=True,
        findings=(ae.Finding(missing, "diagnosis"), ae.Finding(owner, "resolved")),
    ))
    assert previous.progress.unresolved == {missing}
    checked = ae.verify(previous, ae.ExecutionFeedback(
        SCOPE, local=True, findings=(ae.Finding(missing, "resolved"), ae.Finding(owner, "diagnosis")),
    ))
    assert checked.progress.unresolved == {owner}
    report = ae.ExecutionFeedback(
        frozenset({"b"}), retained=SCOPE, deliverable=BOTH, **{result: BOTH},
    )
    partial = ae.verify(checked, report)
    assert (partial.action, partial.reason) == ("finish", "unresolved")
    assert partial.outcome.completed == partial.outcome.deliverable == SCOPE
    assert partial.outcome.pending == {"b"}
    assert not partial.outcome.adopted
