"""在同一预算内按实际调用身份匹配预占和回执。"""

from dataclasses import dataclass, field, replace
from typing import Literal

from .budget import ExecutionBudget, reserve_budget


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
    settled: dict[str, int] = field(default_factory=dict)


@dataclass(frozen=True)
class CallLedger:
    """同一执行载体的当前预算和可核对调用。"""

    budget: ExecutionBudget
    calls: dict[str, CallRecord] = field(default_factory=dict)


@dataclass(frozen=True)
class CallDecision:
    """本次核算原因及后续使用的进展。"""

    reason: str
    ledger: CallLedger


def _save(ledger, budget, record):
    return CallDecision(record.status, CallLedger(budget, ledger.calls | {record.ref.call_id: record}))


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


def record_call(ledger: CallLedger, ref: CallRef, event: str, *, approved: bool = False) -> CallDecision:
    """只接受本次尝试的核准，回执只能更新原调用。"""
    if ref.kind not in ("model", "tool") or not all(
        isinstance(value, str) and value.strip() for value in (ref.call_id, ref.owner)
    ):
        raise ValueError("须提供调用标识、归属和已知类别")
    record = ledger.calls.get(ref.call_id)
    unmetered = ("prepare", "authorize", "internal_check", "preload", "reuse")
    if event in unmetered or (event == "blocked" and not record):
        return CallDecision("unmetered", ledger)
    if event == "reserve" and not record:
        if approved is not True:
            return CallDecision("not_approved", ledger)
        required = {"requests" if ref.kind == "model" else "tools": 1}
        decision = reserve_budget(ledger.budget, required)
        if decision.reason != "allow":
            return CallDecision(decision.reason, ledger)
        return _save(ledger, decision.budget, CallRecord(ref, required))
    if not record or record.ref != ref:
        return CallDecision("unmatched", ledger)
    return _receipt(ledger, record, event)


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
        budget = _account(ledger.budget, charged, charged)
        return _save(ledger, budget, replace(record, reserved={}, status=event, settled=charged))
    return CallDecision("conflict", ledger)
