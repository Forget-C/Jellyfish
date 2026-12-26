"""在同一预算内按实际调用身份匹配预占和回执。"""

from dataclasses import dataclass, field, replace
from typing import Literal

from .corrections import Correction
from .tokens import TokenRequest, TokenUsage
from .budget import BudgetDecision, ExecutionBudget, reserve_budget


@dataclass(frozen=True)
class CallRef:
    """一次真实尝试的稳定身份。各层回调沿用原标识和归属。"""

    call_id: str
    owner: str
    kind: Literal["model", "tool"]


@dataclass(frozen=True)
class CallRecord:
    """本次调用尚未结清的资源与已确认事实。"""

    ref: CallRef
    reserved: dict[str, int]
    status: str = "reserved"
    usage: TokenUsage = field(default_factory=TokenUsage)
    settled: dict[str, int] = field(default_factory=dict)
    correction: Correction | None = None


@dataclass(frozen=True)
class CallLedger:
    """同一执行载体的当前预算和可核对调用。"""

    budget: ExecutionBudget
    calls: dict[str, CallRecord] = field(default_factory=dict)
    rounds: dict[str, Correction] = field(default_factory=dict)


@dataclass(frozen=True)
class CallDecision:
    """本次核算原因及后续使用的进展。"""

    reason: str
    ledger: CallLedger
    capacity: BudgetDecision | None = None


def _save(ledger, budget, record):
    rounds = ledger.rounds
    if "corrections" in record.settled:
        rounds = rounds | {record.correction.diagnosis_id: record.correction}
    return CallDecision(record.status, CallLedger(budget, ledger.calls | {record.ref.call_id: record}, rounds))


def _account(budget, released, charged):
    layers = {}
    for name, layer in budget.layers.items():
        reserved = layer.reserved.copy()
        settled = layer.settled.copy()
        for key, amount in released.items():
            if key in layer.limits:
                reserved[key] -= amount
                if key in charged:
                    settled[key] = settled.get(key, 0) + charged[key]
        layers[name] = replace(layer, reserved=reserved, settled=settled)
    return replace(budget, layers=layers)


MODEL_RESULTS = frozenset(("rejected", "failed", "rate_limited", "timeout", "success"))


def record_call(
    ledger: CallLedger, ref: CallRef, event: str, *, approved: bool = False,
    tokens: TokenRequest | None = None, step: str | None = None,
    usage: TokenUsage | None = None, correction: Correction | None = None,
) -> CallDecision:
    """仅定向处理申请附诊断，独立核验、正常分批和技术重发按普通调用计量。"""
    if ref.kind not in ("model", "tool") or not all(
        isinstance(value, str) and value.strip() for value in (ref.call_id, ref.owner)
    ):
        raise ValueError("须提供调用标识、归属和已知类别")
    record = ledger.calls.get(ref.call_id)
    unmetered = ("prepare", "authorize", "internal_check", "preload", "reuse")
    if event in unmetered or (event == "blocked" and not record):
        return CallDecision("unmetered", ledger)
    if event == "reserve" and not record:
        return _reserve(ledger, ref, approved, tokens, step, correction)
    if not record or record.ref != ref:
        return CallDecision("unmatched", ledger)
    decision = _receipt(ledger, record, event)
    if usage is None or event not in MODEL_RESULTS or decision.reason == "conflict":
        return decision
    return _usage(decision, ref, usage)


def _reserve(ledger, ref, approved, tokens, step, correction):
    if approved is not True:
        return CallDecision("not_approved", ledger)
    required = {"requests" if ref.kind == "model" else "tools": 1}
    if ref.kind == "model" and tokens is None and any(
        {"input", "output"}.intersection(limits)
        for limits in (ledger.budget.model, *(layer.limits for layer in ledger.budget.layers.values()))
    ):
        raise ValueError("受 Token 限制的模型请求须提供完整用量")
    if tokens is not None:
        if ref.kind != "model":
            raise ValueError("仅模型请求可预占 Token")
        required.update(tokens.required())
    if correction is not None:
        reason = _correction_reason(ledger, correction)
        if reason == "start":
            required["corrections"] = 1
        elif reason != "continue":
            return CallDecision(reason, ledger)
    decision = reserve_budget(ledger.budget, required, step=step)
    if decision.reason != "allow":
        return CallDecision(decision.reason, ledger, decision)
    saved = _save(ledger, decision.budget, CallRecord(ref, required, correction=correction))
    return replace(saved, capacity=decision)


def _correction_reason(ledger, correction):
    existing = ledger.rounds.get(correction.diagnosis_id)
    if existing:
        return "continue" if existing == correction else "conflict"
    for record in ledger.calls.values():
        if ("corrections" in record.reserved
                and record.correction.diagnosis_id == correction.diagnosis_id):
            return "verify" if record.correction == correction else "conflict"
    return "start"


def _usage(decision, ref, usage):
    ledger = decision.ledger
    record = ledger.calls[ref.call_id]
    usage = record.usage.supplement(usage)
    if usage is None:
        return CallDecision("conflict", ledger)
    if record.usage == usage:
        return decision
    charged = usage.charges()
    if not charged.keys() <= record.reserved.keys() | record.settled.keys():
        return CallDecision("conflict", ledger)
    pending = record.reserved.copy()
    released = {key: pending.pop(key, 0) for key in charged}
    delta = {key: value - record.settled.get(key, 0) for key, value in charged.items()}
    budget = _account(ledger.budget, released, delta)
    return _save(ledger, budget, replace(record, usage=usage, reserved=pending,
                                         settled=record.settled | charged))


def _receipt(ledger, record, event):
    if event == record.status or event == "reserve" or (event == "sent" and "requests" in record.settled):
        return CallDecision("duplicate", ledger)
    if record.status == "sent" and event in MODEL_RESULTS:
        return _save(ledger, ledger.budget, replace(record, status=event))
    if record.status not in ("reserved", "unknown"):
        return CallDecision("conflict", ledger)
    return _settle(ledger, record, event)


def _settle(ledger, record, event):
    ref = record.ref
    if event == "unknown":
        return _save(ledger, ledger.budget, replace(record, status=event))
    if event == "unsent" or (event == "blocked" and ref.kind == "tool"):
        budget = _account(ledger.budget, record.reserved, {})
        return _save(ledger, budget, replace(record, reserved={}, status=event))
    confirmed = MODEL_RESULTS | {"sent"} if ref.kind == "model" else {"executed"}
    if event in confirmed:
        charged = {"requests" if ref.kind == "model" else "tools": 1}
        if "corrections" in record.reserved:
            charged["corrections"] = 1
        budget = _account(ledger.budget, charged, charged)
        pending = {key: value for key, value in record.reserved.items() if key not in charged}
        return _save(ledger, budget, replace(record, reserved=pending, status=event, settled=charged))
    return CallDecision("conflict", ledger)
