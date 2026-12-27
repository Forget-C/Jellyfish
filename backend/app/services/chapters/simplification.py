"""原文编辑执行依据只来自已核实的任务及主体。"""

from dataclasses import asdict, replace
from hashlib import sha256
import json
import re

from app.agent_execution import ExecutionContext, ExecutionDecision, ExecutionFeedback, ExecutionPolicy, admit, verify
from app.core.contracts.model_provider import ProviderChatEvent, ProviderChatResult
from app.core.identity import Principal
from app.core.integrations.media_provider import ProviderDataError
from app.models.task import Task
from app.schemas.skills.script_processing import ScriptSimplificationResult
from app.services.chapters.editor_usage import APPEARANCE_TEXT_TARGETS, ASSET_ANALYSES
from app.services.directing.task_budget import OUTPUT_LIMIT
from app.services.llm.execution_ledger import OUTPUT_KEYS, has_pending_dispatch, output_limit, receipt_digest, reserve_model


# 精简、资产分析沿用一次备用调用。创意、检查和修复只允许一次完整答复。
SINGLE_RESPONSE = ExecutionPolicy(requests=1, tools=0, corrections=0)
SIMPLIFICATION_POLICY = ExecutionPolicy(requests=2, tools=0, corrections=0)


def freeze_editor(task: Task, principal: Principal) -> None:
    """只为新受理分配操作身份。关联重试继承原策略和原操作。"""
    task.tenant_id = principal.membership.tenant_id
    if not task.retry_of_task_id:
        policy = SIMPLIFICATION_POLICY if task.kind == "script_simplify" or task.kind in ASSET_ANALYSES else SINGLE_RESPONSE
        task.input_snapshot.update(operation_root=task.id, execution_policy=asdict(policy))
    task.execution_progress = {"format_version": 1}
    editor_admission(task, principal)


def editor_admission(task: Task, principal: Principal) -> ExecutionDecision:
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
    if task.target_type in APPEARANCE_TEXT_TARGETS:
        basis = [snapshot["operation_input"], snapshot["execution_config"]]
    context = ExecutionContext(
        principal=principal, carrier="task", carrier_id=task.id, operation_id=snapshot.get("operation_root"),
        goal=task.kind, scope=scope, authorized_scope=scope, claim_id=task.worker_instance_id,
        basis=sha256(json.dumps(basis, sort_keys=True).encode()).hexdigest(),
    )
    decision = admit(context, policy)
    if decision.action != "request":
        raise ProviderDataError(decision.reason)
    return decision


def editor_reservation(params, capability, worker_id, *, reservation_control):
    """原文编辑沿用章节输出上限和提供方更小的单次限制。"""
    ceiling = min(OUTPUT_LIMIT, capability.max_output_tokens or OUTPUT_LIMIT)
    if not any(key in params for key in OUTPUT_KEYS):
        params["max_tokens"] = ceiling
    else:
        ceiling = min(ceiling, output_limit(params))

    def reserve(task, root, principal, body):
        if body.get("tools") or body.get("functions"):
            raise ProviderDataError("unexpected_simplification_tools")
        if any(isinstance(body.get(key), int) and body[key] > ceiling for key in OUTPUT_KEYS):
            raise ProviderDataError("output_limit_exceeded")
        admission = editor_admission(task, principal)
        if task.kind == "script_simplify" or task.target_type == "experiment_session":
            # 精简任务在锁内复核前一笔回执的操作与依据，实验室后台任务也使用自身额度。
            return reserve_model(task, root, admission, body, capability, worker_id, reserve=reservation_control(task))
        return reserve_model(task, root, admission, body, capability, worker_id)

    return reserve


def validate_simplification(response):
    """在框架尝试备用发送前保留已收稿件的错误原因。"""
    from app.services.llm.task_dispatch import DispatchDenied
    try:
        text = response.choices[0].text.strip()
        fenced = re.fullmatch(r"```(?:json)?\s*(.*?)\s*```", text, re.DOTALL)
        raw = json.loads(fenced[1] if fenced else text)
        if isinstance(raw, dict):
            raw.setdefault("simplified_script_text", "")
            raw.setdefault("simplification_summary", "")
        draft = ScriptSimplificationResult.model_validate(raw)
    except (ValueError, RecursionError) as error:
        # 无法解析的 JSON 需要模型修复。合法 JSON 不符合目标类型时可另请普通格式。
        reason = "structure_correction_denied" if isinstance(error, (json.JSONDecodeError, RecursionError)) else "invalid_structure"
        return reason, DispatchDenied("invalid_simplification", "精简稿结构无效，请核对模型输出格式后重试")
    try:
        _check_fields(draft.model_dump())
    except DispatchDenied as error:
        return "semantic_correction_denied", error
    if fenced:
        # 用量已按原始响应计算，交给框架解析前只移除外层代码围栏。
        response.choices[0] = replace(response.choices[0], text=fenced[1])
    return ("lossless_normalization" if fenced else "valid"), None


def _check_fields(result):
    from app.services.llm.task_dispatch import DispatchDenied
    if not result["simplified_script_text"].strip():
        raise DispatchDenied("empty_simplification", "精简正文为空，请核对原文后重新提交")
    if not result["simplification_summary"].strip():
        raise DispatchDenied("missing_simplification_summary", "缺少精简说明，请核对模型输出后重新提交")


def _received_text(task, accepted):
    from app.services.llm.task_dispatch import DispatchDenied
    state = task.execution_progress
    if has_pending_dispatch(state):
        raise DispatchDenied("dispatch_unknown", "原调用是否送达无法核实，已暂停重复发送")
    receipt = state["received"]
    identity = receipt["call_id"]
    request = state["requests"][identity]
    call = state["calls"][identity]
    text = receipt["text"]
    if request["basis"] != accepted.context.basis:
        raise DispatchDenied("task_basis_changed", "原任务依据已变化，无法恢复原答复")
    if (request["operation"] != accepted.context.operation_id or request["finish_reason"] != "stop"
            or call["status"] != "success" or call["ref"]["call_id"] != identity
            or set(call["ref"]["scope"]) != accepted.context.scope):
        raise ValueError("invalid_call")
    if not isinstance(text, str) or receipt_digest(task, identity, text) != receipt["digest"]:
        raise ValueError("invalid_receipt")
    return text


def recover_simplification(task, principal):
    """恢复原响应，无须另行申请模型。"""
    from app.services.llm.task_dispatch import DispatchDenied
    try:
        accepted = editor_admission(task, principal)
        text = _received_text(task, accepted)
    except (ProviderDataError, KeyError, ValueError, TypeError, AttributeError) as exc:
        raise DispatchDenied("execution_progress_invalid", "原执行进展或答复引用不可用，已停止恢复") from exc
    if task.kind != "script_simplify":
        return _restore_editor_candidate(task, text), "valid"
    response = ProviderChatResult([ProviderChatEvent("completed", text=text, finish_reason="stop")], None)
    validation, failure = validate_simplification(response)
    if failure:
        raise failure
    result = ScriptSimplificationResult.model_validate_json(response.choices[0].text).model_dump()
    return result, validation


def _restore_editor_candidate(task, text):
    """只核验收到的冻结答复。不得构建模型、重发或放松选区检查。"""
    from app.services.one_shot_agents import CHAPTER_IDEA, SCRIPT_CONSISTENCY, SCRIPT_REPAIR
    from app.services.chapters.script_operations import check_consistency, optimize_source, validate_repair_input

    snapshot = task.input_snapshot
    operation = {op.key: op for op in (CHAPTER_IDEA, SCRIPT_CONSISTENCY, SCRIPT_REPAIR)}[task.kind]
    if snapshot.get("agent_output_version") != operation.version:
        raise ProviderDataError("task_agent_version_unavailable")
    inputs = operation.input_type.model_validate(snapshot["agent_input"]).model_dump(mode="json")
    if operation is CHAPTER_IDEA:
        result = operation.output_type.model_validate_json(text)
    elif operation is SCRIPT_CONSISTENCY:
        result = check_consistency(None, inputs, received=text)
    else:
        inputs["source_explanations"] = validate_repair_input(
            inputs["script_text"], inputs["consistency"], inputs["source_explanations"])
        result = optimize_source(None, inputs, received=text)
    return result.model_dump()


def deliver_simplification(result, worker_id, *, validation=None, checkpoint=None):
    """交付只核验已有稿和领取权，额度耗尽也不另发结束请求。"""
    async def deliver(db, task):
        accepted = editor_admission(task, db.access.principal)
        if accepted.context.claim_id != worker_id:
            raise ProviderDataError("claim_expired")
        # 恢复核验期间未持锁。终态事务须重读并核对原调用、累计和已收答复。
        if checkpoint is not None and checkpoint != task.execution_progress:
            from app.services.llm.task_dispatch import DispatchDenied
            raise DispatchDenied("execution_progress_invalid", "恢复期间执行进展已变化，已暂停交付")
        if task.kind == "script_simplify":
            _check_fields(result)
        decision = verify(accepted, ExecutionFeedback(verified=accepted.scope, deliverable=accepted.scope))
        if not decision.outcome or not decision.outcome.goal_met:
            raise ProviderDataError(decision.reason)
        state = {**task.execution_progress, "outcome": decision.reason}
        receipt = state.pop("received", None)
        if state.get("calls") and not receipt:
            raise ProviderDataError("invalid_receipt")
        if validation:
            state["requests"][receipt["call_id"]]["validation"] = validation
        task.execution_progress = state

    return deliver
