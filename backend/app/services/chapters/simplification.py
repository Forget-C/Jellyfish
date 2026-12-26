"""精简执行依据只来自已核实的任务及主体。"""

from dataclasses import asdict
from hashlib import sha256
import json

from app.agent_execution import ExecutionContext, ExecutionDecision, ExecutionPolicy, admit
from app.core.identity import Principal
from app.core.integrations.media_provider import ProviderDataError
from app.models.task import Task


# 原流程最多一次结构化提取及一次备用格式调用。仅限精简，无工具和业务修正。
SIMPLIFICATION_POLICY = ExecutionPolicy(requests=2, tools=0, corrections=0)


def freeze_simplification(task: Task, principal: Principal) -> None:
    """只为新受理分配操作身份。关联重试继承原策略和原操作。"""
    task.tenant_id = principal.membership.tenant_id
    if not task.retry_of_task_id:
        task.input_snapshot.update(operation_root=task.id, execution_policy=asdict(SIMPLIFICATION_POLICY))
    task.execution_progress = {"format_version": 1}
    simplification_admission(task, principal)


def simplification_admission(task: Task, principal: Principal) -> ExecutionDecision:
    """受理和领取共用。旧快照不能按新任务的零消耗起步。"""
    snapshot = task.input_snapshot
    progress = task.execution_progress
    if (not isinstance(progress, dict) or progress.get("format_version") != 1
            or task.initiator_user_id != principal.user.user_id or task.tenant_id != principal.membership.tenant_id
            or not all((task.target_type, task.target_id))):
        raise ProviderDataError("invalid_execution_context")
    raw = snapshot.get("execution_policy")
    try:
        policy = ExecutionPolicy(**raw) if raw is not None else None
    except TypeError as exc:
        raise ProviderDataError("invalid_policy") from exc
    scope = frozenset({f"{task.target_type}:{task.target_id}"})
    basis = [snapshot.get(key) for key in ("agent_input", "model_execution_basis", "agent_output_version")]
    context = ExecutionContext(
        principal=principal, carrier="task", carrier_id=task.id, operation_id=snapshot.get("operation_root"),
        goal=task.kind, scope=scope, authorized_scope=scope, claim_id=task.worker_instance_id,
        basis=sha256(json.dumps(basis, sort_keys=True).encode()).hexdigest(),
    )
    decision = admit(context, policy)
    if decision.action != "request":
        raise ProviderDataError(decision.reason)
    return decision
