"""只裁决给定事实，不负责实际外发或正式采用。"""

from dataclasses import dataclass, replace
from typing import Literal

from app.core.identity import Principal

from .budget import BudgetDecision, ExecutionBudget, NecessaryStep, plan_budget
from .evidence import ExecutionProgress, Finding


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

    def inherit(self, **changes: int) -> "ExecutionPolicy":
        """按功能显式继承适用默认策略，仅覆盖声明的差异。"""
        return replace(self, **changes)


@dataclass(frozen=True)
class ExecutionFeedback:
    """业务确认已核验达标的范围。"""

    verified: frozenset[str]
    dependencies: frozenset[str] = frozenset()
    findings: tuple[Finding, ...] = ()


@dataclass(frozen=True)
class ExecutionOutcome:
    """记录核验结论，不推断正式采用。"""

    goal_met: bool
    completed: frozenset[str]
    dependencies: frozenset[str]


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
        or not isinstance(policy.requires_tools, bool)
        or (policy.requires_tools and not policy.tools)
    ):
        return ExecutionDecision(context, policy, "reject", "invalid_policy", context.scope)
    if policy.requires_tools and context.supports_tools is not True:
        return ExecutionDecision(context, policy, "reject", "tools_unsupported", context.scope)
    capacity = None
    action, reason = "request", "admitted"
    if budget is not None:
        task = budget.layers.get("task")
        if task is None:
            raise ValueError("缺少任务预算")
        caps = dict(zip(("requests", "tools", "corrections"), limits))
        bounded = {key: min(value, caps.get(key, value)) for key, value in task.limits.items()}
        layers = budget.layers | {"task": replace(task, limits=bounded)}
        capacity = plan_budget(replace(budget, layers=layers), budget.plan if plan is None else plan)
        if capacity.reason != "allow":
            action, reason = "reject", capacity.reason
    elif plan:
        raise ValueError("必要工作须提供预算")
    return ExecutionDecision(context, policy, action, reason, context.scope, capacity=capacity)


def verify(accepted: ExecutionDecision, feedback: ExecutionFeedback) -> ExecutionDecision:
    """按受理时的目标核对业务反馈。"""
    if accepted.action != "request":
        return accepted
    if not feedback.verified <= accepted.context.scope:
        return replace(accepted, action="reject", reason="unauthorized_scope")
    if any(
        f.problem.goal != accepted.context.goal or f.problem.basis != accepted.context.basis
        for f in feedback.findings
    ):
        return replace(accepted, action="reject", reason="invalid_problem_basis")
    progress = accepted.progress.observe(feedback)
    pending = accepted.context.scope - feedback.verified
    complete = not pending and not feedback.dependencies and not progress.unresolved
    return replace(
        accepted, action="finish", reason="goal_met" if complete else "unresolved",
        scope=pending or accepted.context.scope,
        progress=progress,
        outcome=ExecutionOutcome(complete, feedback.verified, feedback.dependencies),
    )
