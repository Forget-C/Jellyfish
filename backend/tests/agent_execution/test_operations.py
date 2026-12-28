"""V1-02 同一次操作跨轮次和任务。"""

from dataclasses import replace

import pytest

from app import agent_execution as ae
from app.core.identity import Principal


SCOPE = frozenset({"a", "b"})
TURN = ae.ExecutionContext(
    Principal(user=dict(user_id="u", display_name="作者"),
              membership=dict(tenant_id="t", is_tenant_admin=False)),
    "turn", "1", "op", "精简", SCOPE, "v1", SCOPE, True,
)
TASK = replace(TURN, carrier="task", claim_id="batch")


def test_server_verified_operation_key_ignores_carrier_and_separates_goals():
    key = ae.operation_key(TURN, "改写")
    assert key == ae.operation_key(replace(TASK, carrier_id="2", operation_id="new"), "改写")
    assert key != ae.operation_key(replace(TURN, goal="提取"), "改写")
    assert key != ae.operation_key(replace(TURN, scope=frozenset({"a"})), "改写")
    assert key != ae.operation_key(TURN, "另做一版")
    with pytest.raises(ValueError):
        ae.operation_key(TURN, " ")


def operation(requests=3):
    return ae.Operation(ae.operation_key(TURN, "改写"), "op",
                        ae.BudgetLayer({"requests": requests, "tools": 4}))


def work(context):
    return ae.admit(context, ae.ExecutionPolicy(2, 2, 0))


def reserve(op, carrier, ref, **kwargs):
    context = carrier.context
    facts = ae.Eligibility(principal=context.principal, operation_id=context.operation_id, scope=ref.scope,
                           access=True, approved=True, current_claim=context.claim_id)
    if "assignment" not in kwargs and carrier.action == "request":
        kwargs["assignment"] = ae.Assignment.main(
            carrier, "main", frozenset({"inline", "submit", "background", "extra"}),
            actions={"dispatch", "start_task"},
        )
        if ref.kind == "tool":
            kwargs["tool"] = ref.call_id
            if ref.call_id == "submit":
                kwargs["action"] = "start_task"
    return op.record(carrier, ref, "reserve", eligibility=facts, **kwargs)


def test_turn_and_task_have_separate_local_limits_and_charge_each_call_once():
    op = operation()
    turn, task = work(TURN), work(TASK)
    for name, kind in (("reply", "model"), ("inline", "tool"), ("submit", "tool")):
        ref = ae.CallRef(name, TURN.carrier_id, kind, SCOPE)
        op = reserve(op, turn, ref).operation
        op = op.record(turn, ref, "success" if kind == "model" else "executed").operation
    assert reserve(op, turn, ae.CallRef("extra", TURN.carrier_id, "tool", SCOPE)).reason == "exhausted"
    assert reserve(op, task, ref).reason == "wrong_carrier"
    tool = ae.CallRef("background", "batch", "tool", SCOPE)
    op = reserve(op, task, tool).operation
    op = op.record(task, tool, "executed").operation
    assert op.ledger(turn).budget.layers["task"].settled == {"requests": 1, "tools": 2}
    assert op.ledger(task).budget.layers["task"].settled == {"tools": 1}
    assert op.total.settled == {"requests": 1, "tools": 3}
    separate = replace(TURN, goal="提取", operation_id="other")
    other = ae.Operation(ae.operation_key(separate, "改写"), "other", ae.BudgetLayer({"tools": 1}))
    assert reserve(other, work(separate), ref).reason == "reserved"
    with pytest.raises(ValueError, match="归属"):
        op.ledger(work(separate))


def test_terminal_task_late_receipt_updates_operation_only_for_original_attempt():
    first, other = work(TASK), work(replace(TASK, carrier_id="2"))
    ref = ae.CallRef("pending", "batch", "model", SCOPE)
    op = reserve(operation(2), first, ref).operation
    op = op.record(first, ref, "unknown").operation
    end = ae.verify(first, ae.ExecutionFeedback(SCOPE))
    snapshot = op.ledger(end)
    retry = ae.CallRef("retry", "batch", "model", SCOPE)
    assert reserve(op, other, retry).reason == "duplicate_risk"
    assert op.record(other, ref, "late").reason == "wrong_carrier"
    assert reserve(op, end, retry).reason == "terminal"
    late = op.record(end, ref, "late")
    assert late.work == end and end.outcome.goal_met
    assert snapshot.budget.layers["operation"].reserved == {"requests": 1}
    op = late.operation
    assert op.ledger(other).budget.layers["operation"].settled == {"requests": 1}
    assert op.ledger(other).budget.layers["task"].settled == {}
    op = reserve(op, other, retry).operation
    assert reserve(op, work(replace(TURN, carrier_id="3")),
                   ae.CallRef("new", "3", "model", SCOPE)).reason == "verify"
    assert op.record(end, ref, "late").operation == op


def test_autonomous_delegation_narrows_parent_and_flow_can_arrange_specialists():
    main = ae.Assignment.main(work(TASK), "main", frozenset({"read", "edit"}))
    child = main.delegate("editor", scope=frozenset({"a"}), tools=frozenset({"read"}),
                          limits={"requests": 1})
    assert child.conclusion == "candidate"
    with pytest.raises(ValueError, match="循环"):
        child.delegate("main")
    with pytest.raises(ValueError, match="层"):
        child.delegate("other")
    for expansion in (dict(scope=SCOPE), dict(tools={"edit"}), dict(limits={"requests": 2}),
                      dict(limits={"requests": True})):
        with pytest.raises(ValueError):
            child.delegate("reviewer", workflow=True, **expansion)
    review = child.delegate("reviewer", workflow=True)
    assert review.scope == {"a"} and review.tools == {"read"}
    assert review.limits["requests"] == 1


def test_agent_switch_preserves_task_progress_and_charges_original_delegation():
    problem = ae.Problem("精简", "a", "首句", "缺失", "v1")
    progress = ae.ExecutionProgress(unresolved=frozenset({problem}))
    task = replace(work(TASK), progress=progress)
    main = ae.Assignment.main(task, "main", frozenset({"read", "edit"}))
    editor = main.delegate("editor", tools={"read"}, scope={"a"}, limits={"tools": 1})
    review = main.delegate("review", workflow=True)
    ref = ae.CallRef("read", "batch", "tool", editor.scope)
    op = operation()
    assert reserve(op, task, ref, assignment=editor, tool="edit").reason == "tool_denied"
    assert reserve(op, task, replace(ref, scope=SCOPE), assignment=editor,
                   tool="read").reason == "unauthorized_scope"
    op = reserve(op, task, ref, assignment=editor, tool="read").operation
    op = op.record(task, ref, "executed").operation
    assert reserve(op, task, replace(ref, call_id="again"), assignment=editor,
                   tool="read").reason == "exhausted"
    model = ae.CallRef("think", "batch", "model", SCOPE)
    op = reserve(op, task, model, assignment=main).operation
    op = op.record(task, model, "success").operation
    check = ae.CallRef("check", "batch", "tool", SCOPE)
    blocked = reserve(op, task, check, assignment=review, tool="read", dependencies={"source"})
    assert blocked.reason == "dependency" and blocked.operation == op
    result = reserve(op, task, check, assignment=review, tool="read")
    assert result.reason == "reserved" and result.work.progress == task.progress
    op = result.operation.record(task, check, "executed").operation
    assert op.ledger(task).budget.layers["task"].settled == {"requests": 1, "tools": 2}
    assert reserve(op, task, replace(check, call_id="extra"), assignment=review,
                   tool="read").reason == "exhausted"


def test_delegate_cannot_add_write_permission_or_use_a_different_claim():
    task = work(TASK)
    main = ae.Assignment.main(task, "main", frozenset({"edit"}), actions={"dispatch", "write"})
    child = main.delegate("editor", actions={"dispatch"})
    with pytest.raises(ValueError):
        child.delegate("review", actions={"write"}, workflow=True)
    ref = ae.CallRef("attempt", "batch", "tool", SCOPE)
    assert reserve(operation(), task, ref, assignment=child, tool="edit",
                   action="write").reason == "action_denied"
    assert reserve(operation(), task, ref, assignment=main, tool="edit",
                   action="write").reason == "edit_unavailable"
    assert reserve(operation(), task, replace(ref, owner="old"), assignment=child,
                   tool="edit").reason == "claim_expired"


def test_late_tokens_settle_only_original_task_and_delegated_quota():
    layer = ae.BudgetLayer({"requests": 3, "input": 20000, "output": 8000})
    op = replace(operation(), total=layer)
    budget = ae.ExecutionBudget({"task": layer, "operation": layer})
    first, second = (
        ae.admit(replace(TASK, carrier_id=name), ae.ExecutionPolicy(2, 0, 0), budget=budget)
        for name in ("one", "two")
    )
    main = ae.Assignment.main(first, "main", frozenset())
    child = main.delegate("specialist", limits={"input": 10000})
    ref = ae.CallRef("one", "batch", "model", frozenset({"a"}))
    tokens = ae.TokenRequest(10000, 0, 0, 0, 0, 0, 0, 4000)
    op = reserve(op, first, ref, assignment=child, tokens=tokens).operation
    op = op.record(first, ref, "unknown").operation
    end = ae.verify(first, ae.ExecutionFeedback(frozenset()))
    other = replace(ref, call_id="two", scope=frozenset({"b"}))
    op = reserve(op, second, other, tokens=tokens).operation
    snapshot = op.ledger(end)
    op = op.record(end, ref, "late", usage=ae.TokenUsage(7000, 1500)).operation
    assert snapshot.budget.layers["operation"].reserved["input"] == 20000
    assert op.total.settled == {"requests": 1, "input": 7000, "output": 1500}
    assert op.total.reserved == {"requests": 1, "input": 10000, "output": 4000}
    assert op.ledger(second).budget.layers["task"].reserved == op.total.reserved
    assert op.ledger(second).budget.layers["task"].settled == {}
    assert op.quotas[(("task", "one"), child.path)].settled == {"input": 7000}


def test_another_carrier_cannot_spend_required_review():
    op = operation(2)
    plan = {"review": ae.NecessaryStep({"requests": 1}, kind="review")}
    budget = ae.ExecutionBudget({"task": ae.BudgetLayer({"requests": 2}), "operation": op.total}, plan=plan)
    first = ae.admit(TASK, ae.ExecutionPolicy(2, 2, 0), budget=budget)
    ref = ae.CallRef("first", "batch", "model", frozenset({"a"}))
    op = reserve(op, first, ref).operation
    other = work(replace(TASK, carrier_id="2"))
    second = replace(ref, call_id="second", scope=frozenset({"b"}))
    blocked = reserve(op, other, second)
    assert blocked.reason != "reserved" and blocked.operation == op
    assert ae.check_budget(op.ledger(other).budget, {"requests": 1}).checks["operation", "requests"].planned == 1
    review = reserve(op, first, second, step="review")
    assert review.reason == "reserved" and review.operation.total.reserved == {"requests": 2}
    assert not review.operation.ledger(first).budget.plan


def test_register_and_release_plan_before_a_call_preserves_other_carrier():
    op = operation(2)
    task = work(TASK)
    source = op.ledger(task)
    plan = {"review": ae.NecessaryStep({"requests": 1}, kind="review")}
    planned = replace(source, budget=ae.plan_budget(source.budget, plan).budget)
    task = ae.admit(TASK, task.policy, budget=planned.budget)
    op = op.apply(task, op.ledger(task))
    turn = work(TURN)
    assert ae.check_budget(op.ledger(turn).budget, {"requests": 2}).reason == "protected"
    current = op.ledger(task)
    ref = ae.CallRef("turn", "1", "model", SCOPE)
    op = reserve(op, turn, ref).operation
    with pytest.raises(ValueError):
        op.apply(task, replace(current, budget=ae.plan_budget(current.budget, {}).budget))
    latest = op.ledger(task)
    released = op.apply(task, replace(latest, budget=ae.plan_budget(latest.budget, {}).budget))
    assert released.total.reserved == {"requests": 1}
    assert ae.check_budget(released.ledger(turn).budget, {"requests": 1}).reason == "allow"


def test_delegated_time_limits_follow_assignment_and_merge_parallel_activity():
    total = ae.BudgetLayer({"requests": 3, "seconds": 60})
    op = replace(operation(), total=total)
    budget = ae.ExecutionBudget({"task": total, "operation": total})
    task = ae.admit(TASK, ae.ExecutionPolicy(3, 1, 1), budget=budget)
    main = ae.Assignment.main(task, "main", frozenset())
    first = main.delegate("first", limits={"seconds": 1})
    second = main.delegate("second", limits={"seconds": 2})
    ref = ae.CallRef("one", "batch", "model", SCOPE)
    op = reserve(op, task, ref, assignment=first).operation.record(task, ref, "success").operation
    activity = ae.Activity("model", 0, 1)
    op = op.record_time(task, activity)
    other = replace(ref, call_id="two")
    assert reserve(op, task, other, assignment=first).reason == "exhausted"
    op = reserve(op, task, other, assignment=second).operation
    with pytest.raises(ValueError):
        op.record_time(task, ae.Activity("model", 1, 2))
    op = op.record_time(task, activity, assignment=second)
    assert op.total.settled["seconds"] == 1
    assert op.quotas[(("task", "1"), second.path)].settled["seconds"] == 1
    assert op.record_time(task, activity, assignment=second) == op
    assert reserve(op, task, replace(ref, call_id="three"), assignment=second).reason == "reserved"


def test_delegated_review_before_first_call_charges_parent_and_child():
    total = ae.BudgetLayer({"requests": 3, "seconds": 60})
    op = replace(operation(), total=total)
    budget = ae.ExecutionBudget({"task": total, "operation": total})
    task = ae.admit(TASK, ae.ExecutionPolicy(3, 1, 1), budget=budget)
    main = ae.Assignment.main(task, "main", frozenset())
    parent = main.delegate("parent", limits={"seconds": 2})
    child = parent.delegate("child", limits={"seconds": 1}, workflow=True)
    ref = ae.CallRef("attempt", "batch", "model", SCOPE)
    review = ae.Activity("review", 0, 1)
    direct = main.delegate("direct", limits={"seconds": 1})
    charged = op.record_time(task, review, assignment=direct)
    assert reserve(charged, task, ref, assignment=direct).reason == "exhausted"
    op = op.record_time(task, review, assignment=child)
    assert reserve(op, task, ref, assignment=child).reason == "exhausted"
    assert reserve(op, task, ref, assignment=parent).reason == "reserved"
    assert op.record_time(task, review, assignment=parent) == op
    op = op.record_time(task, ae.Activity("review", 1, 2), assignment=parent)
    assert op.total.settled["seconds"] == 2
    assert reserve(op, task, ref, assignment=parent).reason == "exhausted"
    sibling = parent.delegate("other", workflow=True)
    assert reserve(op, task, ref, assignment=sibling).reason == "exhausted"
    changed = main.delegate("parent", limits={"seconds": 3})
    with pytest.raises(ValueError):
        op.record_time(task, review, assignment=changed)
