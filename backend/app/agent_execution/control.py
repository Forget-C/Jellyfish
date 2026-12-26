"""由持有可信事实的宿主裁决一次申请，不负责外发、持久化或推进循环。"""

from dataclasses import dataclass, replace
from collections.abc import Callable

from .admission import ExecutionDecision, ExecutionFeedback, verify
from .basis import BasisCheck, check_basis
from .budget import BudgetDecision, check_budget
from .calls import CallDecision, CallLedger, CallRef, record_call
from .dispatch import DispatchDecision
from .eligibility import Eligibility
from .evidence import Finding, Problem
from .exploration import Exploration
from .human import HumanQuestion, check_human
from .tokens import TokenUsage
from .work import WorkDecision, WorkRequest, reserve_work


@dataclass(frozen=True)
class ControlResult(WorkDecision):
    """提供下次申请应沿用的进展和本次等待的解除条件。"""

    exploration: Exploration
    condition: str | None = None


@dataclass(frozen=True)
class _Review:
    accepted: ExecutionDecision
    current: ExecutionDecision
    verified: ExecutionDecision


@dataclass(frozen=True)
class ExecutionRules:
    """宿主以原受理及同载体最新账本构造，仅采用返回的新账本。"""

    accepted: ExecutionDecision
    ledger: CallLedger
    exploration: Exploration | None = None

    def __post_init__(self):
        if self.accepted.policy:
            budget = self.accepted.policy.bound(self.ledger.budget)
            object.__setattr__(self, "ledger", replace(self.ledger, budget=budget))

    def check(self, required: dict[str, int], *, step: str | None = None) -> BudgetDecision:
        """核对资源，不取得预占。"""
        return check_budget(self.ledger.budget, required, step=step)

    def receipt(self, ref: CallRef, event: str, *, usage: TokenUsage | None = None) -> CallDecision:
        """仅按原调用结算可信事实，包括失权后迟到的用量。"""
        return record_call(self.ledger, ref, event, usage=usage)

    def decide(
        self, eligibility: Eligibility, basis: BasisCheck, feedback: ExecutionFeedback,
        *, work: WorkRequest | None = None, reviewed: frozenset[CallRef] = frozenset(),
        problem: Problem | None = None, question: HumanQuestion | None = None,
        alternative: bool = False, evidence: Finding | None = None,
    ) -> ControlResult:
        """work 表示业务确认有价值的动作。reviewed 仅标记可信的已验回执。

        同一轮沿用完整的探索历史。反证经单独核实后传入 evidence，
        只有本次动作也通过全部约束才返回解除停因的历史。
        """
        history = self.exploration or Exploration(self.accepted.progress)
        accepted = replace(self.accepted, progress=history.progress, capacity=self.check({}))
        if feedback.host_terminal is not False:
            basis = replace(basis, terminal=True)
        write = work and work.ref.kind == "tool" and work.tool_value == "effect"
        current = check_basis(accepted, "write" if write else "read", eligibility, basis).decision

        def result(decision, condition=None):
            return ControlResult(decision, self.ledger, replace(history, progress=decision.progress), condition)

        if current.action != "continue":
            return result(current)
        pending = self._pending(current.scope, reviewed)
        if pending:
            return result(replace(current, action="verify", reason=pending))
        if any(f.problem.object_ref not in current.context.scope for f in feedback.findings):
            return result(replace(current, action="stop", reason="unauthorized_scope"))
        if (evidence and evidence.kind == "effective_decision"
                and evidence.problem.object_ref in current.scope
                and evidence.problem == (problem or (question and question.problem))):
            feedback = replace(feedback, findings=(*feedback.findings, evidence))
        review = verify(accepted, feedback)
        if review.action == "reject" or (review.outcome and review.outcome.goal_met):
            return result(review)
        state = _Review(accepted=replace(accepted, progress=review.progress),
                        current=replace(current, progress=review.progress), verified=review)
        return self._next(
            state, history=history,
            eligibility=eligibility, basis=basis, work=work, question=question,
            problem=problem, alternative=alternative, evidence=evidence,
        )

    def _next(self, state: _Review, *, history, eligibility, basis,
              work, question, problem, alternative, evidence):
        review = state.verified
        pending = history.pending.union(f for f in review.progress.gains if f.problem in history.stopped)
        history = replace(history, progress=review.progress, pending=pending)

        def result(decision, condition=None):
            return ControlResult(decision, self.ledger, history, condition)

        current = state.current
        if question:
            if problem and question.problem != problem:
                return result(replace(current, action="stop", reason="invalid_question"))
            problem = question.problem
            human = check_human(state.accepted, eligibility, basis, question)
            ending = work is None and human.decision.action == "stop"
            if not ending and human.decision.action != "continue":
                condition = question.condition if human.decision.action == "wait" else None
                return result(human.decision, condition)
        if work is None:
            if review.outcome is None:
                review = replace(current, action="verify", reason="review_goal")
            return result(review)
        return self._apply_work(
            state, history=history,
            eligibility=eligibility, basis=basis, work=work, problem=problem,
            alternative=alternative, evidence=evidence,
        )

    def _apply_work(self, state: _Review, *, history, eligibility, basis, work, problem,
                    alternative, evidence):
        current = state.current
        reason = _restriction(current, state.verified, work, problem)
        proposed = history
        if not reason and evidence and problem and evidence.problem == problem:
            proposed = history.reassess(evidence, authorized=True, within_limits=True, terminal=False)
            reason = _problem_restriction(proposed.progress, current.scope, problem)
            if reason:
                history = replace(history, progress=proposed.progress)
        reason = reason or _stopped(proposed, current.scope, problem, work.exploration_step, alternative)
        if reason:
            stopped = replace(current, action="stop", reason=reason, progress=history.progress)
            return ControlResult(stopped, self.ledger, history)
        return self._reserve(state.accepted, eligibility, basis, work, history, proposed)

    def _reserve(self, accepted, eligibility, basis, work, history, proposed):
        if work.ref.kind == "model" or work.tool_value == "inference":
            model = check_basis(accepted, "dispatch", eligibility, basis).decision
            if model.action != "continue":
                return ControlResult(model, self.ledger, history)
        reservation = reserve_work(accepted, self.ledger, eligibility, work)
        if reservation.decision.action != "continue":
            return ControlResult(reservation.decision, self.ledger, history)
        return ControlResult(replace(reservation.decision, progress=proposed.progress),
                             reservation.ledger, proposed)

    def _pending(self, scope, reviewed):
        for record in sorted(self.ledger.calls.values(), key=lambda r: r.ref.call_id):
            if record.ref.scope and record.ref.scope.isdisjoint(scope):
                continue
            if record.status == "reserved" or record.pending:
                return record.status
            if record.status in ("success", "saved", "executed") and record.ref not in reviewed:
                return "received"
        return None


def _restriction(current, review, work, problem):
    scope = current.scope
    if work.ref.scope != scope or (problem and scope != {problem.object_ref}):
        return "unauthorized_scope"
    if current.context.claim_id:
        if work.ref.owner != current.context.claim_id:
            return "claim_expired"
    elif work.ref.owner != current.context.carrier_id:
        return "owner_mismatch"
    if review.outcome and scope & review.outcome.completed:
        return "scope_complete"
    if problem and (problem.goal != current.context.goal or problem.basis != current.context.basis):
        return "invalid_problem_basis"
    return _problem_restriction(current.progress, scope, problem)


def _problem_restriction(progress, scope, problem):
    for fact in progress.facts:
        if (fact.kind == "effective_decision" and fact.problem.object_ref in scope
                and (not problem or fact.problem == problem)):
            return "decision_protected"
    affected = {problem} if problem else {p for p in progress.unresolved if p.object_ref in scope}
    for item in affected:
        released = {f.meaning for f in progress.facts
                    if f.problem == item and f.kind == "dependency_released"}
        if item.dependencies - released:
            return "dependency_pending"
    return None


def _stopped(history, scope, problem, step, alternative):
    if step is None and not problem:
        step = history.current_step
    reasons = set()
    for key in history.stopped.keys() | history.misses.keys():
        if isinstance(key, Problem):
            if key.object_ref not in scope or (problem and problem != key):
                continue
        elif key != step and key not in scope:
            continue
        reason = history.stop_reason(key, alternative=alternative)
        if reason:
            reasons.add(reason)
    return min(reasons, default=None)


class ExecutionControl:
    """交给 Agent 的受限接口。宿主回调绑定当前范围，每次重新核实并保存新账本。

    申请内容须由宿主核定。回执只接受查回引用，事实、资格及是否已验均由宿主提供。
    """

    def __init__(
        self, check: Callable[[dict[str, int]], BudgetDecision],
        decide: Callable[[WorkRequest | None], ControlResult],
        receipt: Callable[[CallRef], CallDecision],
    ):
        self._check = check
        self._decide = decide
        self._receipt = receipt

    def check(self, required: dict[str, int]) -> str:
        """仅反馈资源是否足够，不交出账本。"""
        return self._check(required).reason

    def decide(self, work: WorkRequest | None = None) -> DispatchDecision:
        """申请一次工作或请求裁决，不能提交授权事实。"""
        decision = self._decide(work).decision
        return DispatchDecision(decision.action, decision.reason, decision.scope)

    def receipt(self, ref: CallRef) -> str:
        """请宿主核对指定回执，不能指定结算结果。"""
        return self._receipt(ref).reason
