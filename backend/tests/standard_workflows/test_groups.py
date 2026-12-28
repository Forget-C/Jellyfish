"""同一请求只核对两份已给材料，各自沿用原操作和宿主事实。"""

from dataclasses import replace

import pytest

from app.standard_workflows.groups import Goal, group_request
from tests.standard_workflows.test_carriers import POLICY, host_for, material, workflow


def goals(received):
    flow = workflow(received)
    first = material("甲", "op1")
    second = material("乙", "op2")
    return (Goal(flow, first, POLICY, host_for(first), "本稿"),
            Goal(flow, second, POLICY, host_for(second, used=2), "本稿"))


def test_related_goals_share_request_without_combining_results_or_usage():
    received = []
    group, = group_request("request1", goals(received))
    first, second = group.execute()
    for result, ref, op, used in [(first, "甲", "op1", 1), (second, "乙", "op2", 2)]:
        assert result.decision.reason == "goal_met"
        assert result.submission.key.scope == {ref}
        assert result.submission.basis == "v1"
        assert result.submission.steps[-1].result_ref == ref + "-证明"
        assert result.operation.operation_id == op
        assert result.operation.total.settled == {"requests": used}
        assert not result.operation.carriers
    assert received == [(step, "turn1", {ref}) for ref in "甲乙" for step in ("读取", "核验")]


@pytest.mark.parametrize("reason", ["authorization", "delivery", "cancellation", "recovery", "failure"])
def test_independent_goal_can_wait_without_blocking_other_goal(reason):
    received = []
    first, second = goals(received)
    ready, independent = group_request("request1", (first, replace(second, separate=reason)))
    assert independent.execute()[0].submission.steps[-1].result_ref == "乙-证明"
    assert received == [("读取", "turn1", {"乙"}), ("核验", "turn1", {"乙"})]
    received.clear()
    denied = replace(second.host, eligibility=replace(second.host.eligibility, approved=False))
    second = replace(second, separate=reason, host=denied)
    ready, waiting = group_request("request1", (first, second))
    assert waiting.execute()[0].decision.reason == "approval_denied"
    assert not received
    assert ready.execute()[0].decision.reason == "goal_met"
    assert received == [("读取", "turn1", {"甲"}), ("核验", "turn1", {"甲"})]


@pytest.mark.parametrize("change", ["authorization", "usage", "unrelated"])
def test_uncertain_ownership_is_checked_separately(change):
    received = []
    first, second = goals(received)
    if change == "authorization":
        second = replace(second, host=replace(second.host, eligibility=replace(
            second.host.eligibility, approved=None)))
    elif change == "usage":
        second = replace(second, host=replace(second.host, operations={}))
    else:
        second = replace(second, related="别稿")
    left, right = group_request("request1", (first, second))
    assert left.execute()[0].decision.reason == "goal_met"
    result, = right.execute()
    if change == "unrelated":
        assert result.decision.reason == "goal_met"
        assert len(received) == 4
    else:
        assert result.decision.reason == ("approval_unavailable" if change == "authorization"
                                           else "submission_mismatch")
        assert result.submission is result.operation is None
        assert received == [("读取", "turn1", {"甲"}), ("核验", "turn1", {"甲"})]


def test_one_operation_cannot_be_attributed_to_two_goals():
    received = []
    first, second = goals(received)
    ctx = replace(second.context, operation_id="op1")
    second = replace(second, context=ctx, host=host_for(ctx, used=2))
    with pytest.raises(ValueError, match="op1"):
        group_request("request1", (first, second))
    assert not received


def test_regrouping_cannot_create_another_budget_for_the_same_intent():
    received = []
    first, _ = goals(received)
    ctx = replace(first.context, operation_id="fresh")
    other = replace(first, context=ctx, host=host_for(ctx, used=0), separate="delivery")
    with pytest.raises(ValueError, match="fresh"):
        group_request("request1", (first, other))
    assert not received


@pytest.mark.parametrize("stopped", [False, True])
def test_regrouping_preserves_original_limits_results_and_stops(stopped):
    received = []
    first, second = goals(received)
    host = host_for(second.context, used=3)
    if stopped:
        host = replace(host, eligibility=replace(host.eligibility, stopped_turn="turn1"))
    second = replace(second, host=host)
    for reason in (None, "delivery"):
        groups = group_request("request1", (first, replace(second, separate=reason)))
        assert len(groups) == (2 if reason or stopped else 1)
        left, right = [result for group in groups for result in group.execute()]
        assert left.operation.total.settled == {"requests": 1}
        assert left.submission.steps[-1].result_ref == "甲-证明"
        if stopped:
            assert right.decision.reason == "reply_stopped"
            assert right.submission is right.operation is None
        else:
            assert right.operation.total.settled == {"requests": 3}
            assert right.operation.total.limits == {"requests": 3}
            assert right.submission.steps[-1].result_ref == "乙-证明"
        refs = "甲" if stopped else "甲乙"
        assert received == [(step, "turn1", {ref}) for ref in refs for step in ("读取", "核验")]
        received.clear()
