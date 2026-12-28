"""宿主绑定合成调用事实，沿用操作的最新累计与执行进展。"""

from collections.abc import Callable
from dataclasses import dataclass, replace
from threading import Lock
from typing import Literal

from app import agent_execution as ae


@dataclass(frozen=True)
class Retry:
    """重试由宿主按实际动作分类，每类只有一个推进者。"""

    kind: Literal["technical", "adjustment", "correction"]
    problem: ae.Problem
    evidence: ae.Finding | None = None

    def permits(self, actor, work):
        """专业修正必须关联计轮诊断，工具调整不能冒充模型重试。"""
        if self.kind == "correction":
            return actor == "workflow" and work.correction and self.problem in work.correction.problems
        if self.kind == "adjustment":
            return actor == "specialist" and work.ref.kind == "tool"
        return self.kind == "technical" and actor == "adapter"


@dataclass(frozen=True)
class Metered:
    """宿主提供申请、全目标反馈和确定性回执来源。"""

    work: ae.WorkRequest
    feedback: ae.ExecutionFeedback
    receive: Callable[[ae.CallRef], tuple[str, ...]]
    assignment: ae.Assignment | None = None
    retry: Retry | None = None
    review: Callable[[ae.CallRef], ae.Query] | None = None
    tool: str | None = None

    @property
    def action(self) -> str:
        """模型外发、工具取证和工具写入各自核对委派权限。"""
        if self.work.ref.kind == "model":
            return "dispatch"
        return "write" if self.work.tool_value == "effect" else "read"


class Meter:
    """同一图内的并行节点共用一次操作，按预占和回执分别更新快照。"""

    def __init__(self, accepted: ae.ExecutionDecision, operation: ae.Operation):
        self.accepted = accepted
        self.operation = operation
        self._initial = operation
        self.diverged = False
        self.history = None
        self.reviewed: set[ae.CallRef] = set()
        self.conflicts: list[ae.CallRef] = []
        self._lock = Lock()

    def rules(self):
        """每次申请和最终裁决都读取最新操作。"""
        return ae.ExecutionRules(self.accepted, self.operation.ledger(self.accepted), self.history)

    def _prepare_rules(self, action, facts):
        """估算和预占使用相同的委派路径、最新计划和累计。"""
        if blocked := self._prepare(action, facts):
            return None, blocked
        if not action.assignment:
            return self.rules(), None
        if action.assignment.context != self.accepted.context:
            reason = "wrong_assignment"
        else:
            ledger = self.operation.delegated_ledger(self.accepted, action.assignment)
            if ledger is not None:
                return ae.ExecutionRules(self.accepted, ledger, self.history), None
            reason = "assignment_changed"
        return None, replace(self.accepted, action="stop", reason=reason, scope=action.work.ref.scope)

    def perform(self, action: Metered, facts, receipts: list[str]):
        """只向已获预占的动作交付一次申请。"""
        ref = action.work.ref
        with self._lock:
            rules, blocked = self._prepare_rules(action, facts)
            if blocked:
                return blocked
            result = rules.decide(
                facts.eligibility, facts.basis, action.feedback, work=action.work,
                reviewed=frozenset(self.reviewed),
                problem=action.retry.problem if action.retry else None,
                evidence=action.retry.evidence if action.retry else None,
            )
            if facts.joint_required is not None and result.decision.reason in {
                "reserved", "protected", "verify", "exhausted",
            }:
                blocked = self._joint_limit(rules, result.decision, action.work, facts.joint_required)
            if not blocked and facts.unavailable and result.decision.reason == "reserved":
                blocked = replace(result.decision, action="wait", reason=f"{facts.unavailable}_unavailable",
                                  capacity=None)
            if blocked:
                return blocked
            if result.decision.action != "continue" or result.decision.reason != "reserved":
                self.history = result.exploration
                return result.decision
            if action.assignment:
                # 共享裁决先试算，委派只提交含真实分工与限额的原操作结果。
                reserved = self.operation.record(
                    self.accepted, ref, "reserve", assignment=action.assignment,
                    tool=action.tool, action=action.action,
                    eligibility=facts.eligibility, tokens=action.work.tokens,
                    step=action.work.step, correction=action.work.correction,
                )
                if reserved.reason != "reserved":
                    return replace(result.decision, action="stop", reason=reserved.reason)
                self.operation = reserved.operation
            else:
                self.operation = self.operation.apply(self.accepted, result.ledger)
            self.history = result.exploration
        events = action.receive(ref)
        with self._lock:
            original = self.operation
            for event in events:
                reason = self._receipt(action, event)
                if reason == "conflict":
                    # 同批回执互斥，不能按到达顺序选择结算或释放。
                    self.operation = original
                    self._receipt(action, "unknown")
                    self.conflicts.append(ref)
                    receipts[:] = ["conflict"]
                    return replace(result.decision, action="verify", reason="conflict", scope=ref.scope)
                receipts.append(reason)
        if action.review and any(event in receipts for event in ("saved", "executed")):
            query = action.review(ref)
            with self._lock:
                self.history = self.history.observe(action.work.exploration_step or ref.call_id, (query,))
                self.reviewed.add(ref)
        return result.decision

    @staticmethod
    def _joint_limit(rules, decision, work, required):
        """整体需求只试算，单次申请仍须通过原裁决才能真正预占。"""
        unit = "requests" if work.ref.kind == "model" else "tools"
        try:
            capacity = rules.check(required, step=work.step)
            if not required.get(unit):
                raise ValueError("缺少本次申请")
        except ValueError:
            return replace(decision, action="stop", reason="invalid_requirement", capacity=None)
        if capacity.reason == "allow":
            return None
        status = "verify" if capacity.reason == "verify" else "stop"
        return replace(decision, action=status, reason=capacity.reason, capacity=capacity)

    def _receipt(self, action, event):
        ref = action.work.ref
        if action.assignment:
            receipt = self.operation.record(self.accepted, ref, event)
            self.operation = receipt.operation
        else:
            receipt = self.rules().receipt(ref, event)
            self.operation = self.operation.apply(self.accepted, receipt.ledger)
        return receipt.reason

    def _prepare(self, action, facts):
        if action.retry is None and (facts.retry_actor or action.work.correction):
            return replace(self.accepted, action="stop", reason="retry_owner_mismatch")
        if action.retry and not action.retry.permits(facts.retry_actor, action.work):
            return replace(self.accepted, action="stop", reason="retry_owner_mismatch")
        if action.work.ref.kind == "tool" and action.work.tool_value != facts.tool_value:
            return replace(self.accepted, action="stop", reason="unknown_tool_value")
        return self._replan(action, facts) if facts.plan is not None else None

    def _replan(self, action, facts):
        """先核未决回执，避免同一份计划再次占用已启动的份额。"""
        rules = self.rules()
        if rules.ledger.calls:
            prior = rules.decide(
                facts.eligibility, facts.basis, action.feedback, reviewed=frozenset(self.reviewed),
            ).decision
            if prior.action == "verify" and prior.reason != "review_goal":
                return prior
        if rejected := self._apply_plan(facts.plan):
            return rejected
        if action.work.step is not None and action.work.step not in facts.plan:
            return replace(self.accepted, action="stop", reason="step_not_planned")
        return None

    def _apply_plan(self, plan):
        ledger = self.rules().ledger
        try:
            planned = ae.plan_budget(ledger.budget, plan)
        except ValueError:
            return replace(self.accepted, action="stop", reason="invalid_plan")
        self.operation = self.operation.apply(self.accepted, replace(ledger, budget=planned.budget))
        return None

    def refresh_plan(self, plan):
        """普通动作也可查回复用或取消后的必要工作，不制造新调用。"""
        with self._lock:
            return self._apply_plan(plan)

    def refresh(self, facts):
        """普通动作和计量动作均先对照宿主累计，分叉时停止推进。"""
        with self._lock:
            return self._align(facts)

    def _align(self, facts):
        latest = facts.operation
        if latest and (latest.key != self.operation.key or latest.operation_id != self.operation.operation_id):
            return replace(self.accepted, action="stop", reason="operation_mismatch")
        if latest and latest not in (self._initial, self.operation):
            # 本地已推进时也不能用另一条分支覆盖未结调用。
            if self.operation is self._initial:
                self.operation = latest
            self.diverged = True
        if self.diverged:
            return replace(self.accepted, action="verify", reason="ledger_conflict")
        if facts.reviewed:
            self.reviewed.update(record.ref for record in self.rules().ledger.calls.values()
                                 if record.ref in facts.reviewed and record.needs_review(frozenset()))
        return None
