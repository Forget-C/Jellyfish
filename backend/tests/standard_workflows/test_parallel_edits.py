"""D-05 仅交付候选改动，稿件人工选择由业务保管。"""

from app import agent_execution as ae
from tests.standard_workflows.test_workflow_dispatch import FIRST, LAST, OTHER, execute, paragraph_flow


def test_shared_destination_needs_a_choice_in_either_arrival_order():
    pins = (FIRST, LAST, OTHER)
    for order in (pins, pins[::-1]):
        accepted = []
        outcome = run_edits({FIRST: FIRST, LAST: FIRST, OTHER: OTHER}, order, accepted)
        assert accepted == [(OTHER, "坐")]
        assert outcome.deliverable == outcome.completed == {"乙"}
        assert outcome.pending == {"甲"}
        assert outcome.feedback.gaps == (
            ae.GoalGap("甲", "r1/首段 修改冲突", "v1", "请作者选择 走 / 跑"),
        )


def run_edits(targets, order, accepted, *, selected=None, deliver=lambda reply: (reply,)):
    drafts, received = {}, []

    def coordinate(ctx, valid):
        changes = {}
        for pin, verb in valid.items():
            changes.setdefault(targets[pin], set()).add(verb)
        gaps = []
        for target, verbs in changes.items():
            if selected and target in selected:
                gaps.append(ae.GoalGap(target.object_ref, f"{target.revision}/{target.location} 业务拒绝",
                                       ctx.basis, f"保留作者选择 {selected[target]}"))
            elif len(verbs) > 1:
                choices = " / ".join(sorted(verbs))
                gaps.append(ae.GoalGap(target.object_ref, f"{target.revision}/{target.location} 修改冲突",
                                       ctx.basis, f"请作者选择 {choices}"))
            else:
                try:
                    accepted.append((target, next(iter(verbs))))
                except OSError as exc:
                    gaps.append(ae.GoalGap(target.object_ref, f"{target.revision}/{target.location} 系统失败",
                                           ctx.basis, str(exc)))
        completed = ctx.scope - {gap.scope for gap in gaps}
        return ae.ExecutionFeedback(completed, deliverable=completed, gaps=tuple(gaps))

    flow = paragraph_flow(received, [], drafts, order=order, deliver=deliver, coordinate=coordinate)
    result = execute(flow, drafts, tuple(targets))
    assert tuple(pin for pin, _ in received) == order
    assert result.receipts == result.tasks == ()
    assert result.operation.total == ae.BudgetLayer({"requests": 3}, {"requests": 1})
    assert not result.decision.outcome.adopted
    return result.decision.outcome


def test_author_choice_before_reply_blocks_stale_edit_only():
    accepted, selected = [], {}

    def deliver(reply):
        if reply.pin == FIRST:
            selected[FIRST] = "停"
        return (reply, reply)

    outcome = run_edits({FIRST: FIRST, OTHER: OTHER}, (OTHER, FIRST), accepted,
                        selected=selected, deliver=deliver)
    assert selected == {FIRST: "停"}
    assert accepted == [(OTHER, "坐")]
    assert outcome.deliverable == {"乙"}
    assert outcome.feedback.gaps == (
        ae.GoalGap("甲", "r1/首段 业务拒绝", "v1", "保留作者选择 停"),
    )


def test_disjoint_candidates_are_both_retained():
    accepted = []
    outcome = run_edits({FIRST: FIRST, LAST: LAST}, (LAST, FIRST), accepted)
    assert outcome.goal_met
    assert len(accepted) == 2 and dict(accepted) == {FIRST: "走", LAST: "跑"}


def test_receiver_failure_does_not_turn_into_author_review():
    class Inbox(list):
        def append(self, candidate):
            if candidate[0] == FIRST:
                raise OSError("候选库离线")
            super().append(candidate)

    accepted = Inbox()
    outcome = run_edits({FIRST: FIRST, OTHER: OTHER}, (FIRST, OTHER), accepted)
    assert accepted == [(OTHER, "坐")]
    assert outcome.deliverable == {"乙"}
    assert outcome.feedback.gaps == (
        ae.GoalGap("甲", "r1/首段 系统失败", "v1", "候选库离线"),
    )
