"""只裁决给定事实，不负责实际外发或正式采用。"""

from dataclasses import dataclass, replace
from typing import TYPE_CHECKING, Literal

from app.core.identity import Principal

from .budget import BudgetDecision, ExecutionBudget, NecessaryStep, plan_budget
from .evidence import ExecutionProgress, Finding

if TYPE_CHECKING:
    from .basis import AdoptionReceipt


@dataclass(frozen=True)
class ExecutionContext:
    """由服务端提供的归属和授权，范围以独立业务引用表达。"""

    principal: Principal
    carrier: Literal["task", "turn", "request"]
    carrier_id: str
    operation_id: str
    goal: str
    scope: frozenset[str]
    basis: str
    authorized_scope: frozenset[str]
    supports_tools: bool = False
    claim_id: str | None = None


@dataclass(frozen=True)
class ExecutionPolicy:
    """业务受理时固定的限制。"""

    requests: int
    tools: int
    corrections: int
    requires_tools: bool = False
    allow_empty: bool = False

    def inherit(self, **changes: int) -> "ExecutionPolicy":
        """按功能显式继承适用默认策略，仅覆盖声明的差异。"""
        return replace(self, **changes)

    def bound(self, budget: ExecutionBudget) -> ExecutionBudget:
        """按冻结策略限制最新任务额度，保留操作层及已批准的有限增量。"""
        task = budget.layers.get("task")
        if task is None:
            raise ValueError("缺少任务预算")
        caps = dict(requests=self.requests, tools=self.tools, corrections=self.corrections)
        bounded = {key: min(value, caps.get(key, value)) for key, value in task.limits.items()}
        hard = task.hard | {key: min(cap, task.hard.get(key, cap))
                            for key, cap in caps.items() if key in task.limits}
        layers = budget.layers | {"task": replace(task, limits=bounded, hard=hard)}
        return replace(budget, layers=layers)


@dataclass(frozen=True)
class GoalGap:
    """尚未达成的独立范围、业务依据、可选方向及当前限制。"""

    scope: str
    reason: str
    evidence: str
    next_step: str | None = None
    limitation: str | None = None


@dataclass(frozen=True)
class ExecutionFeedback:
    """verified 为本次已验结果，retained 为业务重核后拟保留的成果。"""

    verified: frozenset[str]
    dependencies: frozenset[str] = frozenset()
    findings: tuple[Finding, ...] = ()
    local: bool = False
    retained: frozenset[str] = frozenset()
    empty: frozenset[str] = frozenset()
    unchanged: frozenset[str] = frozenset()
    deliverable: frozenset[str] = frozenset()
    gaps: tuple[GoalGap, ...] = ()
    agent_ended: bool = False
    host_terminal: bool = False
    receipts: tuple["AdoptionReceipt", ...] = ()


@dataclass(frozen=True)
class ExecutionOutcome:
    """记录核验结论，不推断正式采用。"""

    goal_met: bool
    completed: frozenset[str]
    dependencies: frozenset[str]
    feedback: ExecutionFeedback
    verified: frozenset[str]
    deliverable: frozenset[str]
    pending: frozenset[str]
    adopted: frozenset[str] = frozenset()


@dataclass(frozen=True)
class ExecutionDecision:
    """只描述本次动作，不能充当下一次外发凭据。"""

    context: ExecutionContext
    policy: ExecutionPolicy | None
    action: str
    reason: str
    scope: frozenset[str]
    outcome: ExecutionOutcome | None = None
    progress: ExecutionProgress = ExecutionProgress()
    capacity: BudgetDecision | None = None


def admit(
    context: ExecutionContext, policy: ExecutionPolicy | None, *,
    budget: ExecutionBudget | None = None, plan: dict[str, NecessaryStep] | None = None,
) -> ExecutionDecision:
    """核对受理条件并给出首个允许的动作。"""
    refs = (context.carrier_id, context.operation_id, context.goal, context.basis)
    if (
        not isinstance(context.principal, Principal)
        or context.carrier not in ("task", "turn", "request")
        or not isinstance(context.scope, frozenset)
        or not context.scope
        or not all(isinstance(ref, str) and ref.strip() for ref in (*refs, *context.scope))
    ):
        return ExecutionDecision(context, policy, "reject", "invalid_context", frozenset())
    if not isinstance(context.authorized_scope, frozenset) or not context.scope <= context.authorized_scope:
        return ExecutionDecision(context, policy, "reject", "unauthorized_scope", context.scope)
    if policy is None:
        return ExecutionDecision(context, policy, "reject", "missing_policy", context.scope)
    limits = (policy.requests, policy.tools, policy.corrections)
    if (
        any(not isinstance(value, int) or isinstance(value, bool) or value < 0 for value in limits)
        or not policy.requests
        or not all(isinstance(flag, bool) for flag in (policy.requires_tools, policy.allow_empty))
        or (policy.requires_tools and not policy.tools)
    ):
        return ExecutionDecision(context, policy, "reject", "invalid_policy", context.scope)
    if policy.requires_tools and context.supports_tools is not True:
        return ExecutionDecision(context, policy, "reject", "tools_unsupported", context.scope)
    capacity = None
    action, reason = "request", "admitted"
    if budget is not None:
        capacity = plan_budget(policy.bound(budget), budget.plan if plan is None else plan)
        if capacity.reason != "allow":
            action, reason = "reject", capacity.reason
    elif plan:
        raise ValueError("必要工作须提供预算")
    return ExecutionDecision(context, policy, action, reason, context.scope, capacity=capacity)


def verify(accepted: ExecutionDecision, feedback: ExecutionFeedback) -> ExecutionDecision:
    """局部提交只更新进展。结束预核对由业务汇总当前候选、保留成果和缺口。

    可直接接续 reserve_work 的已收待验决定。返回结果不授权写入，
    生效前仍须以原受理、最新进展和当前事实调用 check_basis。
    """
    if accepted.action != "request" and (accepted.action, accepted.reason) != ("verify", "received"):
        return accepted
    verified = feedback.verified | feedback.retained
    gaps = frozenset(gap.scope for gap in feedback.gaps)
    reported = verified | feedback.empty | feedback.unchanged | feedback.deliverable | gaps
    reported |= {receipt.scope for receipt in feedback.receipts}
    if not reported <= accepted.context.scope:
        return replace(accepted, action="reject", reason="unauthorized_scope")
    if any(
        f.problem.goal != accepted.context.goal or f.problem.basis != accepted.context.basis
        for f in feedback.findings
    ):
        return replace(accepted, action="reject", reason="invalid_problem_basis")
    progress = accepted.progress.observe(feedback)
    if feedback.local:
        return replace(accepted, action="request", reason="local_verified", scope=verified, progress=progress)
    blocked = gaps | {problem.object_ref for problem in progress.unresolved}
    if accepted.policy.allow_empty is not True:
        blocked |= feedback.empty
    completed = verified - blocked
    pending = accepted.context.scope - completed
    complete = not pending and not feedback.dependencies and not progress.unresolved
    outcome = ExecutionOutcome(
        complete, completed, feedback.dependencies, feedback, verified,
        feedback.deliverable & completed, pending,
        frozenset(r.scope for r in feedback.receipts if r.belongs_to(accepted.context)),
    )
    return replace(
        accepted, action="finish", reason="goal_met" if complete else "unresolved",
        scope=pending or accepted.context.scope, progress=progress, outcome=outcome,
    )
