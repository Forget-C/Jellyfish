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
    """载体已锁定。全新操作由自己承载，重试须锁定并复核原归属。"""
    owner = task.input_snapshot["operation_root"]
    if not task.retry_of_task_id:
        if owner != task.id:
            raise ProviderDataError("invalid_operation_owner")
        return task
    root = await db.get(Task, owner, with_for_update=True, populate_existing=True)
    fields = ("kind", "project_id", "tenant_id", "initiator_user_id", "target_type", "target_id")
    if not root or root.retry_of_task_id or root.input_snapshot.get("operation_root") != owner:
        raise ProviderDataError("invalid_operation_owner")
    if (any(getattr(root, key) != getattr(task, key) for key in fields)
            or root.input_snapshot.get("agent_input") != task.input_snapshot.get("agent_input")
            or (root.execution_progress or {}).get("format_version") != 1):
        raise ProviderDataError("invalid_operation_owner")
    return root


def _layers(task, root):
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


def _save_task_state(task, root, state):
    """关联任务仅在首任务保存操作层，轮次与独立任务直接保存完整进展。"""
    if root is not task:
        layers = state["layers"]
        original = root.execution_progress
        pending = set(original.get("pending_tasks", []))
        pending.discard(task.id)
        if _unresolved(_CALLS.validate_python(state["calls"])):
            pending.add(task.id)
        root.execution_progress = {
            **original, "pending_tasks": sorted(pending),
            "layers": {**original.get("layers", {}), "operation": layers.pop("operation")},
        }
    task.execution_progress = state


def save_ledger(state, ledger):
    """调用及其两层累计由同一载体事务提交。"""
    return {
        **state,
        "layers": _LAYERS.dump_python(ledger.budget.layers, mode="json"),
        "calls": _CALLS.dump_python(ledger.calls, mode="json"),
    }


def reserve_model(task, root, admission, body, capability, worker_id):
    """沿用任务领取、撤销状态与已保存的累计。"""
    state, ref = reserve_request(
        task.execution_progress, admission, body, capability, worker_id, task.worker_instance_id,
        cancelled=task.id if task.cancel_requested_at else None, layers=_layers(task, root),
    )
    _save_task_state(task, root, state)
    return ref


def reserve_request(state, admission, body, capability, owner, claim, *, cancelled=None, input_estimate=None, layers=None):
    """按最终报文预占，未指定业务估算时按 UTF-8 字节估算。"""
    limits = [body[key] for key in OUTPUT_KEYS if key in body]
    if len(limits) != 1 or not isinstance(limits[0], int) or isinstance(limits[0], bool) or limits[0] <= 0:
        raise ProviderDataError("invalid_output_limit")
    output = limits[0]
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
    reserved = reserve_work(admission, ledger, facts, WorkRequest(ref, tokens=tokens))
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
    reason = _finish_reason(response)
    if isinstance(response, str):
        result = record_call(ledger, ref, "failed" if response == "unavailable" else response)
    else:
        usage = response_usage(response, state["requests"][ref.call_id])
        event = {"stop": "success", "refusal": "rejected", "content_filter": "rejected",
                 "tool_calls": "success", "rate_limited": "rate_limited"}.get(reason, "failed")
        result = record_call(ledger, ref, event if active else "late", usage=usage)
    if result.reason in ("conflict", "unmatched"):
        raise ProviderDataError(result.reason)
    state["requests"][ref.call_id]["finish_reason"] = reason
    return save_ledger(state, result.ledger), reason


async def settle_model(access, task_id, ref, response, *, assess=None):
    """在 Worker 循环重读原调用，只有该调用可结算本次响应。"""
    async with access.session() as db, db.begin():
        task = await db.get(Task, task_id, with_for_update=True)
        state = task.execution_progress
        active = task.worker_instance_id == ref.owner and task.status == "running" and not task.cancel_requested_at
        root = await operation_owner(db, task)
        state, reason = settle_request(state, ref, response, active, layers=_layers(task, root))
        _save_task_state(task, root, state)
        validation = failure = None
        if active and assess and reason == "stop":
            text = response.choices[0].text
            task.execution_progress["received"] = dict(
                call_id=ref.call_id, text=text, digest=receipt_digest(task, ref.call_id, text),
            )
    if not active:
        raise ProviderDataError("claim_expired")
    if assess and reason == "stop":
        validation, failure = assess(response)
        async with access.session() as db, db.begin():
            task = await db.get(Task, task_id, with_for_update=True)
            if task.worker_instance_id != ref.owner or task.status != "running" or task.cancel_requested_at:
                raise ProviderDataError("claim_expired")
            state = deepcopy(task.execution_progress)
            if state["received"]["call_id"] != ref.call_id:
                raise ProviderDataError("unmatched")
            state["requests"][ref.call_id]["validation"] = validation
            if failure:
                state.pop("received")
            task.execution_progress = state
    return reason, validation, failure


def execute_turn_tool(state, admission, claim, *, value):
    """已核参工具进入执行时在同一锁内预占并记一次，后续模型独立申请。"""
    context = admission.context
    budget = admission.policy.bound(ExecutionBudget(_LAYERS.validate_python(state["layers"])))
    ledger = CallLedger(budget, _CALLS.validate_python(state["calls"]))
    ref = CallRef(uuid4().hex, context.claim_id, "tool", scope=context.scope)
    facts = Eligibility(principal=context.principal, operation_id=context.operation_id, scope=context.scope,
                        current_claim=claim, access=True, approved=True, edit=value == "effect")
    reserved = reserve_work(admission, ledger, facts, WorkRequest(ref, tool_value=value))
    if reserved.decision.action != "continue":
        raise ProviderDataError(reserved.decision.reason)
    return save_ledger(state, record_call(reserved.ledger, ref, "executed").ledger)
