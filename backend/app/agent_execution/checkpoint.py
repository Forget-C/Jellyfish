"""用原执行的可信进展定位恢复步骤，不产生新预占或写入。"""

from dataclasses import dataclass, replace

from .admission import ExecutionContext, ExecutionDecision
from .basis import BasisCheck, BasisReview, check_current
from .calls import CallLedger, CallRef
from .dispatch import check_dispatch
from .eligibility import Eligibility, check_eligibility
from .exploration import Exploration


@dataclass(frozen=True)
class ExecutionCheckpoint:
    """accepted 是原受理，提供探索历史时以其中的最新进展为准。

    pending_effects 是需查回原记录的范围。未明确待验调用时，保守核对所有可靠保存的响应。
    """

    accepted: ExecutionDecision
    ledger: CallLedger
    exploration: Exploration | None = None
    pending_effects: frozenset[str] = frozenset()
    pending_responses: frozenset[CallRef] | None = None
    completed: frozenset[str] = frozenset()


def resume(point: ExecutionCheckpoint, eligibility: Eligibility, basis: BasisCheck) -> BasisReview:
    """仅定位待处理步骤。外发、写入及消耗仍分别申请，余额沿用原账本。"""
    return resume_from(point, eligibility, basis, origin=None)


def resume_from(
    point: ExecutionCheckpoint, eligibility: Eligibility, basis: BasisCheck, *, origin: ExecutionContext | None,
) -> BasisReview:
    """原地恢复与关联接续共用核对路径，执行资格始终按当前载体检查。"""
    progress = point.exploration.progress if point.exploration else point.accepted.progress
    work = replace(point.accepted, capacity=None,
                   progress=replace(progress, gains=frozenset(), neutral=frozenset()))
    checked = check_eligibility(work, "read", eligibility)
    if checked.action != "continue":
        return BasisReview(checked)
    review = check_current(checked, basis, False, origin=origin)
    decision = review.decision
    if decision.action != "continue":
        return review
    missing = decision.scope & point.pending_effects
    if missing:
        return replace(review, decision=replace(
            decision, action="reconcile", reason="verify_effect", scope=missing,
        ))
    remaining = decision.scope - point.completed
    if not remaining:
        return replace(review, decision=replace(decision, action="verify", reason="review_goal"))
    original = _original_call(point, replace(decision, scope=remaining))
    if original:
        return replace(review, decision=original)
    pending = remaining & {f.problem.object_ref for f in decision.progress.awaiting_delivery}
    return replace(review, decision=replace(
        decision, scope=pending or remaining, reason="awaiting_delivery" if pending else "resume",
    ))


def _original_call(point, decision):
    # 只要风险范围相交就先核实。已保存响应由业务标注是否仍待验。
    uncertain = {
        record.ref for record in point.ledger.calls.values()
        if record.pending
    }
    responses = point.pending_responses
    if responses is None:
        responses = frozenset(r.ref for r in point.ledger.calls.values() if r.status == "saved")
    for ref in sorted(uncertain | responses,
                      key=lambda r: (r not in uncertain, r.call_id)):
        scope = decision.scope & (ref.scope or decision.scope)
        if scope:
            result = check_dispatch(point.ledger, ref, eligible=True, basis_current=True)
            return replace(decision, action=result.action, reason=result.reason, scope=scope)
    return None
