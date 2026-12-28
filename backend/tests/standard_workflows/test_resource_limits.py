"""F-02、F-05。核对合成稿件，接收方只登记已获准的调用。"""

from dataclasses import replace

import pytest

from app import agent_execution as ae
from tests.standard_workflows.test_metering import goal, material, run
from tests.standard_workflows.test_workflow_plan import REVIEW


def constrained(received, total, *, ctx=None, operation=None, **changes):
    item = goal(ctx or material("甲", "op1"), received)
    host = item.host
    step, = host.authorized
    facts = replace(host.refresh(step), **changes)
    operation = operation or replace(host.operations["op1"], total=total)
    return replace(item, host=replace(host, operations={"op1": operation}, refresh=lambda _: facts))


@pytest.mark.parametrize("status,limit,held,plan,reason,next_step", [
    ("capacity", 8, 0, {}, "capacity_unavailable", "wait_capacity"),
    ("service", 8, 0, {}, "service_unavailable", "wait_service"),
    (None, 5, 0, {"review": REVIEW}, "protected", "complete_required_work"),
    (None, 5, 1, {}, "verify", "reconcile_calls"),
    (None, 4, 0, {}, "exhausted", "stop"),
])
def test_shortage_explains_affected_work(status, limit, held, plan, reason, next_step):
    received = []
    total = ae.BudgetLayer({"requests": limit}, {"requests": 4}, {"requests": held})
    result, = run(constrained(received, total, unavailable=status, plan=plan))
    assert not received and not result.receipts
    assert result.decision.scope == {"甲"}
    assert result.decision.reason == reason
    assert result.resource_action == next_step


def test_joint_requirement_stays_whole_while_independent_work_continues():
    received = []
    total = ae.BudgetLayer({"requests": 8}, {"requests": 4}, {"requests": 1})
    item = constrained(received, total, plan={"review": REVIEW}, joint_required={"requests": 3})
    separate = goal(material("乙", "op2"), received)
    revoked = goal(material("丙", "op3"), received, changes={"approved": False})
    joint, independent, denied = run(replace(item, policy=ae.ExecutionPolicy(8, 0, 0)), separate, revoked)
    assert [call.scope for call in received] == [frozenset({"乙"})]
    assert independent.receipts == ("saved", "duplicate")
    assert denied.decision.reason == "approval_denied"
    assert joint.decision.reason == "verify"
    check = joint.decision.capacity.checks["operation", "requests"]
    assert (check.remaining, check.gap, check.planned) == (2, 1, 1)
    assert joint.operation.total == total
    assert not joint.receipts and not joint.deliverable


def test_extension_keeps_task_limit_and_unapproved_resource():
    received = []
    total = ae.BudgetLayer({"requests": 4, "tools": 0}, {"requests": 4},
                           extendable=frozenset({"requests"}))
    needs = {"requests": 4, "tools": 1}
    item = constrained(received, total, joint_required=needs)
    blocked, = run(item)
    assert blocked.resource_action == "request_extension"
    assert blocked.decision.capacity.checks["operation", "requests"].gap == 4
    assert blocked.decision.capacity.checks["operation", "tools"].gap == 1
    operation = item.host.operations["op1"]
    accepted = ae.admit(item.context, item.policy)
    approval = ae.BudgetApproval("a", "op1", None, "requests", 4, True, True, True)
    for wrong in (replace(approval, operation_id="op2"), replace(approval, carrier=("task", "other"))):
        assert ae.extend_budget(operation, accepted, wrong, needs).reason == "wrong_scope"
    added = ae.extend_budget(operation, accepted, approval, needs)
    assert added.reason == "extended"
    assert added.operation.total.effective_limits() == {"requests": 8, "tools": 0}
    result, = run(constrained(received, total, operation=added.operation, joint_required=needs))
    assert result.resource_action == "stop"
    checks = result.decision.capacity.checks
    assert {(layer, resource): c.gap for (layer, resource), c in checks.items() if c.gap} == {
        ("task", "requests"): 1, ("task", "tools"): 1, ("operation", "tools"): 1,
    }
    assert not received
    allowed, = run(constrained(received, total, operation=added.operation))
    assert len(received) == 1 and allowed.operation.total.settled == {"requests": 5}


@pytest.mark.parametrize("changes,reason", [
    ({"approved": False}, "approval_denied"),
    ({"future_revoked": True}, "future_revoked"),
])
def test_wait_then_stop_across_carriers_preserves_independent_delivery(changes, reason):
    received = []
    total = ae.BudgetLayer({"requests": 8}, {"requests": 4}, {"requests": 1})
    kept = frozenset({"乙"})
    scope = kept | {"甲"}
    feedback = ae.ExecutionFeedback(frozenset(), retained=kept, deliverable=kept)
    operation = None
    for carrier, name, expected in [("turn", "turn1", "service_unavailable"),
                                    ("turn", "turn1", reason), ("request", "request1", reason)]:
        ctx = replace(material("甲", "op1"), carrier=carrier, carrier_id=name)
        waiting = expected == "service_unavailable"
        item = constrained(received, total, ctx=ctx, unavailable="service" if waiting else None,
                           plan={"review": REVIEW} if waiting else None)
        ctx = replace(ctx, scope=scope, authorized_scope=scope)
        key = ae.operation_key(ctx, "首次")
        host = item.host
        operation = operation or replace(host.operations["op1"], key=key)
        step, = host.authorized
        facts = host.refresh(step)
        if not waiting:
            facts = replace(facts, eligibility=replace(facts.eligibility, **changes))
        host = replace(host, operations={"op1": operation}, refresh=lambda _: facts, retained_feedback=feedback,
                       submissions={"request1": replace(host.submissions["request1"], key=key)},
                       eligibility=replace(host.eligibility, scope=scope))
        result, = run(replace(item, host=host, context=ctx, flow=replace(item.flow, feedback=lambda _: feedback)))
        assert result.decision.reason == expected
        assert result.deliverable == {"乙"}
        assert not result.receipts and not received
        operation = result.operation or operation
        assert operation.total == total
        assert operation.carriers["turn", "turn1"].budget.plan == {"review": REVIEW}


@pytest.mark.parametrize("needs", [{}, {"requests": -1}, {"requests": 0}, {"other": 1}])
def test_invalid_joint_minimum_never_starts(needs):
    received = []
    result, = run(constrained(received, ae.BudgetLayer({"requests": 8}), joint_required=needs))
    assert result.decision.reason == "invalid_requirement"
    assert not received and not result.receipts
