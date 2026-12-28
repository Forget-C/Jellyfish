"""F-03。甲仅允许 turn1 发一次，回执矛盾时保留占用并阻止重发。"""

from dataclasses import replace

import pytest

from app import agent_execution as ae
from tests.standard_workflows.test_carriers import POLICY, material
from tests.standard_workflows.test_metering import goal, run


def change(item, **changes):
    step, = item.host.authorized
    action = replace(item.host.actions[step], **changes)
    return replace(item, host=replace(item.host, actions={step: action}))


@pytest.mark.parametrize("delegated", [False, True])
@pytest.mark.parametrize("events", [("unsent", "saved"), ("saved", "unsent")])
def test_conflict_holds_call_until_verified(delegated, events):
    received = []
    item = goal(material("甲", "op1"), received, delegated=delegated)

    def receive(ref):
        received.append(ref)
        return events

    result, = run(change(item, receive=receive))
    assert (result.decision.action, result.decision.reason) == ("verify", "conflict")
    assert result.conflicts == tuple(received)
    assert result.decision.scope == frozenset({"甲"})
    assert result.operation.total.reserved == {"requests": 1}
    assert result.operation.total.settled == {"requests": 1}
    step, = item.host.authorized
    other = replace(item.host.actions[step].work.ref, call_id="next")
    retry = change(item, work=ae.WorkRequest(other))
    again, = run(replace(retry, host=replace(retry.host, operations={"op1": result.operation})))
    assert again.decision.action == "verify"
    assert [ref.call_id for ref in received] == ["op1-check"]


@pytest.mark.parametrize("delegated", [False, True])
@pytest.mark.parametrize("changes, reason", [
    ({"owner": "turn2"}, "owner_mismatch"),
    ({"scope": frozenset({"乙"})}, "unauthorized_scope"),
])
def test_invalid_reservation_never_reaches_receiver(delegated, changes, reason):
    received = []
    item = goal(material("甲", "op1"), received, delegated=delegated)
    step, = item.host.authorized
    ref = replace(item.host.actions[step].work.ref, **changes)
    work = ae.WorkRequest(ref)
    accepted = ae.admit(item.context, POLICY)
    ledger = item.host.operations["op1"].ledger(accepted)
    direct = ae.reserve_work(accepted, ledger, item.host.eligibility, work)
    assert direct.decision.reason == reason and direct.ledger == ledger
    if delegated:
        operation = item.host.operations["op1"]
        denied = operation.record(accepted, ref, "reserve", eligibility=item.host.eligibility,
                                  assignment=item.host.actions[step].assignment)
        assert denied.operation == operation and denied.reason != "reserved"
    result, = run(change(item, work=work))
    assert result.decision.reason == reason
    assert result.operation is None and not result.receipts and not received


def test_later_plan_usage_and_hold_supersede_entry_snapshot():
    received = []
    item = goal(material("甲", "op1"), received, used=0)
    step, = item.host.authorized
    facts = item.host.refresh(step)
    accepted = ae.admit(item.context, POLICY)
    old = item.host.operations["op1"].ledger(accepted)
    plan = {"review": ae.NecessaryStep({"requests": 1}, "review")}
    planned = ae.plan_budget(old.budget, plan)
    latest = item.host.operations["op1"].apply(accepted, replace(old, budget=planned.budget))
    for name, event in [("prior", "saved"), ("pending", "unknown")]:
        ref = ae.CallRef(name, "turn1", "model", item.context.scope)
        reservation = ae.reserve_work(accepted, latest.ledger(accepted), facts.eligibility, ae.WorkRequest(ref))
        latest = latest.apply(accepted, reservation.ledger)
        receipt = ae.ExecutionRules(accepted, latest.ledger(accepted)).receipt(ref, event)
        latest = latest.apply(accepted, receipt.ledger)
    with pytest.raises(ValueError, match="操作已有更新"):
        latest.apply(accepted, old)
    host = replace(item.host, refresh=lambda _: replace(facts, operation=latest))
    result, = run(replace(item, host=host))
    assert (result.decision.action, result.decision.reason) == ("verify", "ledger_conflict")
    assert result.operation == latest
    assert latest.ledger(accepted).budget.plan == plan
    assert latest.total.reserved == latest.total.settled == {"requests": 1}
    assert not received


@pytest.mark.parametrize("delegated", [False, True])
def test_other_target_cannot_fund_action(delegated):
    received = []
    item = goal(material("甲", "op1"), received, delegated=delegated)
    other = goal(material("乙", "op2"), received).host.operations["op2"]
    host = replace(item.host, refresh=lambda step: replace(item.host.refresh(step), operation=other))
    result, = run(replace(item, host=host))
    assert result.decision.reason == "operation_mismatch"
    assert result.operation is None and not received


@pytest.mark.parametrize("delegated", [False, True])
def test_one_valid_hold_matches_direct_reservation(delegated):
    received = []
    item = goal(material("甲", "op1"), received, delegated=delegated)
    step, = item.host.authorized
    action = item.host.actions[step]
    accepted = ae.admit(item.context, POLICY)
    ledger = item.host.operations["op1"].ledger(accepted)
    direct = ae.reserve_work(accepted, ledger, item.host.eligibility, action.work)
    assert direct.decision.reason == "reserved"

    def receive(ref):
        received.append(ref)
        return ("unknown", "unknown")

    result, = run(change(item, receive=receive))
    assert received == [action.work.ref]
    assert result.receipts == ("unknown", "duplicate")
    for snapshot, held, remaining in [(ledger, 0, 2), (direct.ledger, 1, 1),
                                      (result.operation.ledger(accepted), 1, 1)]:
        check = ae.check_budget(snapshot.budget, {"requests": 1}).checks["operation", "requests"]
        assert (check.reserved, check.remaining) == (held, remaining)
