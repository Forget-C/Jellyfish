"""仅核对当前动作，不授予下一步许可。"""

from dataclasses import dataclass, replace
from typing import Literal

from app.core.identity import Principal
from .admission import ExecutionDecision


@dataclass(frozen=True, kw_only=True)
class Eligibility:
    """服务端按本次操作、范围和动作提供的最新事实，None 表示暂无法核实。"""

    principal: Principal | None
    operation_id: str
    scope: frozenset[str]
    access: bool | None
    approved: bool | None
    edit: bool | None = None
    current_claim: str | None = None
    panel_closed: bool = False
    stopped_turn: str | None = None
    future_revoked: bool = False
    cancelled_task: str | None = None


def check_eligibility(
    accepted: ExecutionDecision,
    action: Literal["read", "dispatch", "write", "start_task", "settle_usage", "verify_effect"],
    facts: Eligibility,
) -> ExecutionDecision:
    """单独检查给定动作，放行仍需核实依据和资源。

    reconcile 只允许内部核对原调用消耗或既有生效记录。匹配由回执规则负责，
    不允许以此读取受限资源、采用迟到内容或恢复执行。
    """
    if accepted.action == "reject":
        return accepted
    if accepted.action != "request":
        return replace(accepted, action="reject", reason="not_admission")
    work = replace(accepted, scope=facts.scope)
    context = work.context
    if not isinstance(facts.scope, frozenset) or not facts.scope or not facts.scope <= context.scope:
        return replace(work, action="stop", reason="unauthorized_scope")
    if context.operation_id != facts.operation_id:
        return replace(work, action="stop", reason="operation_mismatch")
    if action in ("settle_usage", "verify_effect"):
        return replace(work, action="reconcile", reason=action)
    return _check_active(work, action, facts)


def _check_active(work: ExecutionDecision, action: str, facts: Eligibility) -> ExecutionDecision:
    context = work.context
    if action not in ("read", "dispatch", "write", "start_task"):
        return replace(work, action="reject", reason="invalid_action")
    if context.carrier == "task" and context.carrier_id == facts.cancelled_task:
        return replace(work, action="stop", reason="task_cancelled")
    if context.carrier == "turn" and context.carrier_id == facts.stopped_turn:
        return replace(work, action="stop", reason="reply_stopped")
    if facts.future_revoked and (context.carrier != "task" or action == "start_task"):
        return replace(work, action="stop", reason="future_revoked")
    return _check_permissions(work, action, facts)


def _check_permissions(work: ExecutionDecision, action: str, facts: Eligibility) -> ExecutionDecision:
    context = work.context
    checks = {"access": facts.access, "approval": facts.approved}
    if action == "write":
        checks["edit"] = facts.edit
    if facts.principal is None:
        checks["identity"] = None
    else:
        checks["identity"] = facts.principal.user.user_id == context.principal.user.user_id
        checks["tenant"] = facts.principal.membership.tenant_id == context.principal.membership.tenant_id
    if context.carrier == "task" or context.claim_id is not None:
        if not isinstance(context.claim_id, str) or not context.claim_id.strip():
            return replace(work, action="stop", reason="missing_claim")
        if facts.current_claim is None:
            checks["claim"] = None
        elif context.claim_id != facts.current_claim:
            return replace(work, action="stop", reason="claim_expired")
    for name, value in checks.items():
        if value is not None and value is not True:
            return replace(work, action="stop", reason=f"{name}_denied")
    for name, value in checks.items():
        if value is None:
            return replace(work, action="verify", reason=f"{name}_unavailable")
    return replace(work, action="continue", reason="eligible")
