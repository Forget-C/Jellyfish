"""F-02。合成宿主只授权甲，回执由本地接收方提供。"""

from dataclasses import replace

import pytest

from app import agent_execution as ae
from app.standard_workflows.carriers import Action
from tests.standard_workflows.test_metering import goal, material, run


REVIEW = ae.NecessaryStep({"requests": 1}, "review")


def attempt(received, plan, *, limit=8, step=None, previous=None, call_id="op1-check", pending=False):
    item = goal(material("甲", "op1"), received)
    host = item.host
    key, = host.authorized
    action = host.actions[key]
    facts = replace(host.refresh(key), plan=plan)
    total = ae.BudgetLayer({"requests": limit}, {"requests": 4}, {"requests": 1})
    operation = previous or replace(host.operations["op1"], total=total)
    ref = replace(action.work.ref, call_id=call_id)
    action = replace(action, work=replace(action.work, step=step, ref=ref))
    if pending:
        action = replace(action, receive=lambda call: received.append(call) or ())
    host = replace(host, operations={"op1": operation}, refresh=lambda _: facts, actions={key: action})
    result, = run(replace(item, host=host, policy=ae.ExecutionPolicy(limit, 0, 0)))
    return result


@pytest.mark.parametrize("limit, left", [(8, 2), (10, 4)])
def test_optional_request_leaves_review_protected(limit, left):
    received = []
    result = attempt(received, {"review": REVIEW}, limit=limit)
    assert [call.call_id for call in received] == ["op1-check"]
    assert result.receipts == ("saved", "duplicate")
    budget = result.operation.ledger(result.decision).budget
    assert budget.plan == {"review": REVIEW}
    assert ae.check_budget(budget, {"requests": left - 1}).reason == "allow"
    assert ae.check_budget(budget, {"requests": left}).reason != "allow"


def test_review_consumes_plan_once_and_prior_receipt_prevents_reissue():
    received = []
    plan = {"review": REVIEW}
    blocked = attempt(received, plan, limit=6)
    assert not received and not blocked.receipts
    assert blocked.decision.reason == "verify"
    result = attempt(received, plan, limit=6, step="review", previous=blocked.operation)
    assert result.receipts == ("saved", "duplicate")
    assert result.operation.total.settled == {"requests": 5}
    assert result.operation.total.reserved == {"requests": 1}
    assert not result.operation.ledger(result.decision).budget.plan
    replay = attempt(received, plan, limit=6, step="review", previous=result.operation)
    assert replay.decision.reason == "received"
    assert (replay.operation or result.operation) == result.operation
    assert len(received) == 1


def test_reused_review_releases_plan_without_another_request():
    item = goal(material("甲", "op1"), [])
    host = item.host
    step, = host.authorized
    accepted = ae.admit(item.context, item.policy)
    op = host.operations["op1"]
    ledger = op.ledger(accepted)
    budget = ae.plan_budget(ledger.budget, {"review": REVIEW}).budget
    op = op.apply(accepted, replace(ledger, budget=budget))
    facts = replace(host.refresh(step), plan={})
    host = replace(host, actions={step: Action("read", lambda _: "已核实")},
                   operations={"op1": op}, refresh=lambda _: facts)
    result, = run(replace(item, host=host))
    assert result.receipts == ("已核实",)
    assert result.operation.total == op.total
    assert not result.operation.ledger(accepted).budget.plan


def test_refresh_only_reserves_remaining_work_and_skips_cancelled_step():
    received = []
    operation = None
    for needed, remaining in [
        (("review", "sources", "proof"), 0),
        (("review", "proof"), 1),  # 已查回来源
        (("review",), 2),  # 取消补证
        (("review",), 2),
        (("review", "sources"), 1),  # 来源失效
    ]:
        plan = dict.fromkeys(needed, REVIEW)
        result = attempt(received, plan, step="cancelled", previous=operation)
        assert result.decision.reason == "step_not_planned"
        operation = result.operation or operation
        budget = operation.ledger(result.decision).budget
        assert budget.plan == plan
        assert ae.check_budget(budget, {"requests": 1}).checks["operation", "requests"].remaining == remaining
    assert not received


def test_selected_order_requires_dependencies_and_preserves_other_step():
    received = []
    plan = {"first": REVIEW, "chosen": replace(REVIEW, dependencies=frozenset({"first"}))}
    denied = attempt(received, plan, step="chosen")
    assert denied.decision.reason == "dependency"
    assert not received
    plan["chosen"] = REVIEW
    accepted = attempt(received, plan, step="chosen", previous=denied.operation)
    assert accepted.receipts == ("saved", "duplicate")
    assert len(received) == 1
    assert accepted.operation.ledger(accepted.decision).budget.plan == {"first": REVIEW}


def test_new_optional_call_cannot_restore_plan_over_unreviewed_receipt():
    received = []
    plan = {"review": REVIEW}
    first = attempt(received, plan, step="review")
    other = attempt(received, plan, previous=first.operation, call_id="optional")
    assert other.decision.reason == "received"
    assert (other.operation or first.operation) == first.operation
    assert len(received) == 1


def test_invalid_review_plan_does_not_dispatch():
    received = []
    result = attempt(received, {"review": ae.NecessaryStep({"requests": -1})})
    assert result.decision.reason == "invalid_plan"
    assert not received and not result.receipts and result.operation is None


def test_started_review_has_only_actual_hold():
    received = []
    result = attempt(received, {"review": REVIEW}, step="review", pending=True)
    assert result.decision.reason == "reserved"
    assert len(received) == 1 and not result.receipts
    budget = result.operation.ledger(result.decision).budget
    assert not budget.plan
    view = ae.check_budget(budget, {"requests": 2}).checks["operation", "requests"]
    assert (view.settled, view.reserved, view.remaining) == (4, 2, 2)
