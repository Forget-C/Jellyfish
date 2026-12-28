"""F-04。turn1 仅可核验甲，取材用途由宿主核实，试算不代表实际接收。"""

from dataclasses import replace

import pytest

from app import agent_execution as ae
from tests.standard_workflows.test_carriers import material
from tests.standard_workflows.test_metering import goal, run


def tool(received, value, exhausted=None, *, declared=None):
    item = goal(replace(material("甲", "op1"), supports_tools=True), received)
    step, = item.host.authorized
    action = item.host.actions[step]
    limits = {"requests": 1, "tools": 1, "input": 5, "output": 5}
    spent = {exhausted: limits[exhausted]} if exhausted else {}
    task = ae.CallLedger(ae.ExecutionBudget({"task": ae.BudgetLayer(limits)}))
    op = replace(item.host.operations["op1"], total=ae.BudgetLayer(limits, spent),
                 carriers={("turn", "turn1"): task})

    def receive(ref):
        received.append(ref)
        return ("executed", "executed")

    work = ae.WorkRequest(replace(action.work.ref, kind="tool"), tool_value=declared or value)
    facts = replace(item.host.refresh(step), tool_value=value)
    host = replace(item.host, refresh=lambda _: facts,
                   actions={step: replace(action, work=work, receive=receive)}, operations={"op1": op})
    return replace(item, host=host, policy=replace(item.policy, tools=1))


def test_unverified_evidence_label_cannot_bypass_followup():
    received = []
    item = tool(received, "inference", "requests", declared="evidence")
    result, = run(item)
    assert not received and not result.receipts
    assert result.decision.reason == "unknown_tool_value"


@pytest.mark.parametrize("value,allowed,tool_name,reason", [
    ("evidence", "read", "extract", "received"),
    ("evidence", "read", "other", "tool_denied"),
    ("effect", "read", "extract", "action_denied"),
    ("effect", "write", "extract", "received"),
    ("inference", "read", "extract", "no_followup"),
])
def test_delegated_tool_respects_assignment(value, allowed, tool_name, reason):
    received = []
    item = tool(received, value)
    step, = item.host.authorized
    accepted = ae.admit(item.context, item.policy)
    primary = ae.Assignment.main(accepted, "作者", frozenset({"extract"}), actions={"read", "write"})
    child = primary.delegate("编辑", actions={allowed}, limits={"tools": 1, "requests": 0})
    facts = item.host.refresh(step)
    facts = replace(facts, eligibility=replace(facts.eligibility, edit=True))
    action = replace(item.host.actions[step], assignment=child, tool=tool_name)
    host = replace(item.host, actions={step: action}, refresh=lambda _: facts)
    result, = run(replace(item, host=host))
    assert result.decision.reason == reason
    if reason == "received":
        assert received == [action.work.ref]
        assert result.receipts == ("executed", "duplicate")
        assert result.operation.total.settled == {"tools": 1}
        assert result.operation.quotas[("turn", "turn1"), child.path].settled == {"tools": 1}
    else:
        assert not received and not result.receipts and not result.operation


def trial(item):
    step, = item.host.authorized
    accepted = ae.admit(item.context, item.policy)
    ledger = item.host.operations["op1"].ledger(accepted)
    facts = item.host.refresh(step)
    action = item.host.actions[step]
    return ae.ExecutionRules(accepted, ledger).decide(
        facts.eligibility, facts.basis, action.feedback, work=action.work, reviewed=facts.reviewed,
    )


@pytest.mark.parametrize("resource", ["requests", "input", "output", None])
@pytest.mark.parametrize("value", ["inference", "evidence"])
def test_tool_follows_direct_reservation(resource, value):
    received = []
    item = tool(received, value, resource)
    direct = trial(item)
    result, = run(item)
    before = item.host.operations["op1"].total
    if resource and value == "inference":
        assert direct.decision == result.decision
        assert (result.decision.action, result.decision.reason) == ("stop", "no_followup")
        assert direct.ledger.budget.layers["operation"] == before
        assert not result.operation and not result.receipts and not received
        assert not result.decision.outcome
    else:
        assert (direct.decision.action, direct.decision.reason) == ("continue", "reserved")
        assert direct.ledger.budget.layers["operation"].reserved == {"tools": 1}
        assert received == [ae.CallRef("op1-check", "turn1", "tool", item.context.scope)]
        assert result.receipts == ("executed", "duplicate")
        assert result.operation.total.settled == before.settled | {"tools": 1}
        assert not any(result.operation.total.reserved.values())


@pytest.mark.parametrize("change", ["content", "access", "capacity", None])
def test_actual_inference_rechecks_after_successful_tool(change):
    received = []
    item = tool(received, "inference")
    result, = run(item)
    assert result.receipts == ("executed", "duplicate")
    model = goal(item.context, received)
    step, = model.host.authorized
    action = model.host.actions[step]
    tokens = ae.TokenRequest(1, 1, 0, 0, 1, 0, 0, 2)
    work = replace(action.work, ref=replace(action.work.ref, call_id="followup"), tokens=tokens)
    problem = ae.Problem("核对材料", "甲", "正文", "证据", "v1")
    action = replace(action, review=lambda _: ae.Query(problem))
    host = replace(model.host, operations={"op1": result.operation},
                   actions={step: replace(action, work=work)})
    model = replace(model, host=host, policy=item.policy)
    assert trial(model).decision.reason == "received"
    pending, = run(model)
    assert pending.decision.reason == "received" and not pending.receipts and len(received) == 1
    checked = replace(host.refresh(step), reviewed=frozenset(received))
    host = replace(host, refresh=lambda _: checked)
    model = replace(model, host=host)
    assert trial(model).decision.reason == "reserved"
    if change == "content":
        work = replace(work, tokens=replace(tokens, tool_results=5))
        host = replace(host, actions={step: replace(action, work=work)})
    elif change == "access":
        facts = host.refresh(step)
        host = replace(host, refresh=lambda _: replace(facts, eligibility=replace(facts.eligibility, access=False)))
    elif change == "capacity":
        total = replace(result.operation.total, settled={"tools": 1, "requests": 1})
        host = replace(host, operations={"op1": replace(result.operation, total=total)})
    actual = replace(model, host=host)
    direct = trial(actual)
    final, = run(actual)
    if change:
        assert direct.decision.action != "continue"
        assert final.decision.reason == direct.decision.reason
        assert not final.receipts and final.operation is None and not final.decision.outcome
        assert len(received) == 1
    else:
        assert final.decision.reason == "goal_met"
        assert received[1:] == [work.ref]
        assert final.operation.total.reserved == {"input": 3, "output": 2, "requests": 0, "tools": 0}


def test_evidence_still_requires_access():
    received = []
    item = tool(received, "evidence", "input")
    step, = item.host.authorized
    facts = item.host.refresh(step)
    denied = replace(facts, eligibility=replace(facts.eligibility, access=False))
    item = replace(item, host=replace(item.host, refresh=lambda _: denied))
    result, = run(item)
    assert result.decision.reason == trial(item).decision.reason
    assert not received and not result.operation and not result.receipts
