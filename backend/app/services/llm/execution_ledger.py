"""任务或轮次 JSON 中的模型调用与累计层。只记录请求摘要，不保存提示或凭据。"""

from copy import deepcopy
from hashlib import sha256
import json
from uuid import uuid4

from pydantic import TypeAdapter

from app.agent_execution import (
    BudgetLayer, CallLedger, CallRecord, CallRef, Eligibility, ExecutionBudget, TokenRequest,
    TokenUsage, WorkRequest, record_call, reserve_work,
)
from app.core.integrations.media_provider import ProviderDataError
from app.models.task import Task
from app.services.execution_limits import OPERATION_LIMITS


_LAYERS = TypeAdapter(dict[str, BudgetLayer])
_CALLS = TypeAdapter(dict[str, CallRecord])
OUTPUT_KEYS = ("max_tokens", "max_completion_tokens", "max_output_tokens")


def has_pending_dispatch(progress):
    """关联重试没有单独的重复风险授权，原预占和未决外发均须暂停。"""
    calls = _CALLS.validate_python((progress or {}).get("calls", {}))
    return bool((progress or {}).get("pending_tasks")) or _unresolved(calls)


def _unresolved(calls):
    return any(call.status == "reserved" or call.pending for call in calls.values())


async def operation_owner(db, task):
    """载体已锁定。全新操作由自己承载，关联任务须锁定并复核原归属。"""
    owner = task.input_snapshot["operation_root"]
    variants = (task.kind == "text_chat" and task.target_type == "canvas_node"
                and task.operation_source == "assistant" and task.input_snapshot.get("canvas_variants"))
    if not task.retry_of_task_id and (not variants or owner == task.id):
        if owner != task.id:
            raise ProviderDataError("invalid_operation_owner")
        return task
    root = await db.get(Task, owner, with_for_update=True, populate_existing=True)
    fields = ("kind", "project_id", "tenant_id", "initiator_user_id", "target_type", "target_id")
    if not root or root.retry_of_task_id or root.input_snapshot.get("operation_root") != owner:
        raise ProviderDataError("invalid_operation_owner")
    if variants:
        if root.input_snapshot.get("canvas_variants") != variants or task.retry_of_task_id:
            raise ProviderDataError("invalid_operation_owner")
        # 每一版有独立的画布节点，归属由同一画布、卡片和首版审批绑定。
        fields = ("kind", "project_id", "tenant_id", "initiator_user_id", "target_type", "operation_source")
    if (any(getattr(root, key) != getattr(task, key) for key in fields)
            or root.input_snapshot.get("agent_input") != task.input_snapshot.get("agent_input")
            or (root.execution_progress or {}).get("format_version") != 1):
        raise ProviderDataError("invalid_operation_owner")
    return root


def model_layers(task, root):
    layers = {}
    for name, row in (("task", task), ("operation", root)):
        state = row.execution_progress
        if "layers" in state:
            layers[name] = state["layers"][name]
        elif state.get("calls") or state.get("requests"):
            raise ProviderDataError("invalid_execution_progress")
        else:
            layers[name] = BudgetLayer(OPERATION_LIMITS.copy())
    return _LAYERS.validate_python(layers)


def save_ledger(state, ledger):
    """调用及其两层累计由同一载体事务提交。"""
    return {
        **state,
        "layers": _LAYERS.dump_python(ledger.budget.layers, mode="json"),
        "calls": _CALLS.dump_python(ledger.calls, mode="json"),
    }


def reserve_model(task, root, admission, body, capability, worker_id, *, reserve=reserve_work):
    """沿用任务领取、撤销状态与已保存的累计。"""
    return reserve_request(
        task.execution_progress, admission, body, capability, worker_id, task.worker_instance_id,
        cancelled=task.id if task.cancel_requested_at else None, layers=model_layers(task, root), reserve=reserve,
    )


def output_limit(body):
    """提供方可选三种字段名，每次请求只能有一个正整数上限。"""
    limits = [body[key] for key in OUTPUT_KEYS if key in body]
    if len(limits) != 1 or not isinstance(limits[0], int) or isinstance(limits[0], bool) or limits[0] <= 0:
        raise ProviderDataError("invalid_output_limit")
    return limits[0]


def reserve_request(state, admission, body, capability, owner, claim, *, cancelled=None,
                    input_estimate=None, layers=None, reserve=reserve_work):
    """按最终报文预占，未指定业务估算时按 UTF-8 字节估算。"""
    output = output_limit(body)
    payload = json.dumps(body, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()
    model = dict(input=capability.max_input_tokens or OPERATION_LIMITS["input"],
                 output=capability.max_output_tokens or OPERATION_LIMITS["output"])
    if capability.context_window:
        model["input"] = max(0, min(model["input"], capability.context_window - output))
    if layers is None:
        layers = _LAYERS.validate_python(state["layers"]) if "layers" in state else {
            name: BudgetLayer(state["limits"].copy()) for name in ("task", "operation")
        }
    budget = admission.policy.bound(ExecutionBudget(layers, model))
    ledger = CallLedger(budget, _CALLS.validate_python(state.get("calls", {})))
    if any(call.status == "reserved" for call in ledger.calls.values()):
        raise ProviderDataError("pending_call")
    context = admission.context
    ref = CallRef(uuid4().hex, owner, "model", scope=context.scope)
    facts = Eligibility(principal=context.principal, operation_id=context.operation_id, scope=context.scope,
                        current_claim=claim, access=True, approved=True,
                        cancelled_task=cancelled)
    source, size = input_estimate or ("utf8_bytes", len(payload))
    tokens = TokenRequest(0, size, 0, 0, 0, 0, 0, output)
    reserved = reserve(admission, ledger, facts, WorkRequest(ref, tokens=tokens))
    if reserved.decision.action != "continue":
        raise ProviderDataError(reserved.decision.reason)
    state = save_ledger(state, reserved.ledger)
    state["requests"] = dict(state.get("requests", {}))
    state["requests"][ref.call_id] = dict(
        operation=context.operation_id, basis=context.basis, digest=sha256(payload).hexdigest(),
        input_source=source, input=size, output=output, model=model,
    )
    return state, ref


def _count(raw, key):
    value = raw.get(key) if isinstance(raw, dict) else None
    return value if isinstance(value, int) and not isinstance(value, bool) and value >= 0 else None


def response_usage(response, request):
    """完整文本可按 UTF-8 字节估算。工具或不完整输出缺报时保留占用。"""
    raw = response.usage if isinstance(response.usage, dict) else {}
    reported_input = _count(raw, "prompt_tokens")
    reported_output = _count(raw, "completion_tokens")
    cached = _count(raw.get("prompt_tokens_details", raw.get("input_tokens_details")), "cached_tokens")
    if cached is not None and reported_input is not None and cached > reported_input:
        cached = None
    estimated_input = request["input"] if reported_input is None else None
    estimated_output = None
    # 只看可见正文无法覆盖额外的推理、音频等输出。
    details = raw.get("completion_tokens_details") or raw.get("output_tokens_details")
    if reported_output is None and not details and response.choices and all(
        choice.finish_reason == "stop" and choice.text and not choice.tool_calls
        for choice in response.choices
    ):
        estimated_output = sum(len(choice.text.encode()) for choice in response.choices)
    source = request["input_source"] if estimated_input is not None else None
    if estimated_output is not None and source != "utf8_bytes":
        source = f"{source}+utf8_bytes" if source else "utf8_bytes"
    return TokenUsage(
        input=reported_input, output=reported_output, cached=cached, cost_micros=_count(raw, "cost_micros"),
        estimated_input=estimated_input, estimated_output=estimated_output,
        source=source,
    )


def _finish_reason(response):
    if isinstance(response, str):
        return response
    if len(response.choices) != 1:
        return "invalid_response"
    choice = response.choices[0]
    if choice.tool_calls and choice.finish_reason in ("stop", "tool_calls"):
        return "tool_calls"
    return choice.finish_reason or "incomplete"


def receipt_digest(task, identity, text):
    """绑定合法接收时的主体、目标和原始调用，防止跨任务串用。"""
    data = [task.tenant_id, task.initiator_user_id, task.id, task.project_id, task.target_type,
            task.target_id, identity, text, task.execution_progress["layers"], task.execution_progress["calls"]]
    return sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()


def settle_request(state, ref, response, active, *, layers=None):
    """按原调用结算，返回可在原载体事务中保存的进展。"""
    state = {**state, "requests": deepcopy(state["requests"])}
    ledger = CallLedger(ExecutionBudget(layers or _LAYERS.validate_python(state["layers"])),
                        _CALLS.validate_python(state["calls"]))
    record = ledger.calls.get(ref.call_id)
    if not record or record.ref != ref or ref.call_id not in state["requests"]:
        raise ProviderDataError("unmatched")
    reason = _finish_reason(response)
    if isinstance(response, str):
        result = record_call(ledger, ref, "failed" if response == "unavailable" else response)
    else:
        usage = response_usage(response, state["requests"][ref.call_id])
        event = {"stop": "success", "refusal": "rejected", "content_filter": "rejected",
                 "tool_calls": "success", "rate_limited": "rate_limited"}.get(reason, "failed")
        if reason in ("partial", "sent") and response.choices[0].kind == "error":
            # 已收到的用量可以结算，但未收到结束信号，不能解开相同请求的重发保护。
            event = reason
        if not active and record.status not in ("reserved", "unsent") and not record.pending:
            # 已终结的原调用只允许补充实报，不能用迟到正文覆盖原结果或重新估算。
            reason = state["requests"][ref.call_id]["finish_reason"]
            usage = TokenUsage(usage.input, usage.output, usage.cached, usage.cost_micros)
            event = record.status
        elif not active:
            event = "late"
        result = record_call(ledger, ref, event, usage=usage)
    if result.reason in ("conflict", "unmatched"):
        raise ProviderDataError(result.reason)
    state["requests"][ref.call_id]["finish_reason"] = reason
    return save_ledger(state, result.ledger), reason


def turn_tool_ledger(state, admission, claim, *, value):
    """按同一轮次和最新操作累计复核工具，读取本身不产生调用。"""
    context = admission.context
    budget = admission.policy.bound(ExecutionBudget(_LAYERS.validate_python(state["layers"])))
    ledger = CallLedger(budget, _CALLS.validate_python(state.get("calls", {})))
    facts = Eligibility(principal=context.principal, operation_id=context.operation_id, scope=context.scope,
                        current_claim=claim, access=True, approved=True, edit=value == "effect")
    return ledger, facts


def execute_turn_tool(state, admission, claim, *, value, reserve=reserve_work):
    """已核参工具进入执行时在同一锁内预占并记一次，后续模型独立申请。"""
    ledger, facts = turn_tool_ledger(state, admission, claim, value=value)
    ref = CallRef(uuid4().hex, admission.context.claim_id, "tool", scope=admission.context.scope)
    reserved = reserve(admission, ledger, facts, WorkRequest(ref, tool_value=value))
    if reserved.decision.action != "continue":
        raise ProviderDataError(reserved.decision.reason)
    return save_ledger(state, record_call(reserved.ledger, ref, "executed").ledger)
