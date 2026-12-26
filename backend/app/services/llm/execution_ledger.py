"""任务 JSON 中的模型调用与累计层。只记录请求摘要，不保存提示或凭据。"""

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


def save_ledger(task, root, ledger):
    """调用及其两层累计由同一任务事务提交。"""
    layers = _LAYERS.dump_python(ledger.budget.layers, mode="json")
    if root is not task:
        state = root.execution_progress
        # 同一操作还可从祖先发起重试，不能借此绕开子任务的未决送达。
        pending = set(state.get("pending_tasks", []))
        pending.discard(task.id)
        if _unresolved(ledger.calls):
            pending.add(task.id)
        root.execution_progress = {
            **state, "pending_tasks": sorted(pending),
            "layers": {**state.get("layers", {}), "operation": layers.pop("operation")},
        }
    task.execution_progress = {
        **task.execution_progress,
        "layers": layers,
        "calls": _CALLS.dump_python(ledger.calls, mode="json"),
    }


def reserve_model(task, root, admission, body, capability, worker_id):
    """对最终 JSON 的 UTF-8 字节作保守估算，不等同于模型 Tokenizer 计数。"""
    limits = [body[key] for key in OUTPUT_KEYS if key in body]
    if len(limits) != 1 or not isinstance(limits[0], int) or isinstance(limits[0], bool) or limits[0] <= 0:
        raise ProviderDataError("invalid_output_limit")
    output = limits[0]
    payload = json.dumps(body, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()
    model = dict(input=capability.max_input_tokens or OPERATION_LIMITS["input"],
                 output=capability.max_output_tokens or OPERATION_LIMITS["output"])
    if capability.context_window:
        model["input"] = max(0, min(model["input"], capability.context_window - output))
    state = task.execution_progress
    layers = _layers(task, root)
    budget = admission.policy.bound(ExecutionBudget(layers, model))
    ledger = CallLedger(budget, _CALLS.validate_python(state.get("calls", {})))
    if any(call.status == "reserved" for call in ledger.calls.values()):
        raise ProviderDataError("pending_call")
    context = admission.context
    ref = CallRef(uuid4().hex, worker_id, "model", scope=context.scope)
    facts = Eligibility(principal=context.principal, operation_id=context.operation_id, scope=context.scope,
                        current_claim=task.worker_instance_id, access=True, approved=True,
                        cancelled_task=task.id if task.cancel_requested_at else None)
    tokens = TokenRequest(0, len(payload), 0, 0, 0, 0, 0, output)
    reserved = reserve_work(admission, ledger, facts, WorkRequest(ref, tokens=tokens))
    if reserved.decision.action != "continue":
        raise ProviderDataError(reserved.decision.reason)
    save_ledger(task, root, reserved.ledger)
    state = task.execution_progress
    state.setdefault("requests", {})[ref.call_id] = dict(
        operation=context.operation_id, basis=context.basis, digest=sha256(payload).hexdigest(),
        input_source="utf8_bytes", input=len(payload), output=output, model=model,
    )
    return ref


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
    return TokenUsage(
        input=reported_input, output=reported_output, cached=cached, cost_micros=_count(raw, "cost_micros"),
        estimated_input=estimated_input, estimated_output=estimated_output,
        source="utf8_bytes" if estimated_input is not None or estimated_output is not None else None,
    )


def _finish_reason(response):
    if isinstance(response, str):
        return response
    if len(response.choices) != 1:
        return "invalid_response"
    choice = response.choices[0]
    if choice.tool_calls:
        return "tool_calls"
    return choice.finish_reason or "incomplete"


def receipt_digest(task, identity, text):
    """绑定合法接收时的主体、目标和原始调用，防止跨任务串用。"""
    data = [task.tenant_id, task.initiator_user_id, task.id, task.project_id, task.target_type,
            task.target_id, identity, text, task.execution_progress["layers"], task.execution_progress["calls"]]
    return sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()


async def settle_model(access, task_id, ref, response, *, assess=None):
    """在 Worker 循环重读原调用，只有该调用可结算本次响应。"""
    async with access.session() as db, db.begin():
        task = await db.get(Task, task_id, with_for_update=True)
        state = task.execution_progress
        root = await operation_owner(db, task)
        ledger = CallLedger(ExecutionBudget(_layers(task, root)),
                            _CALLS.validate_python(state["calls"]))
        active = task.worker_instance_id == ref.owner and task.status == "running" and not task.cancel_requested_at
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
        validation = failure = None
        save_ledger(task, root, result.ledger)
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
