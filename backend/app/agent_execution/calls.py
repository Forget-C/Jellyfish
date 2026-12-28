"""在同一预算内按实际调用身份匹配预占和回执。"""

from dataclasses import dataclass, field, replace
from typing import TYPE_CHECKING, Literal

from .corrections import Correction
from .tokens import TokenRequest, TokenUsage
from .budget import BudgetDecision, ExecutionBudget, reserve_budget

if TYPE_CHECKING:
    from .operations import Carrier, Operation


@dataclass(frozen=True)
class CallRef:
    """一次真实尝试的稳定身份。各层回调沿用原标识和归属。"""

    call_id: str
    owner: str
    kind: Literal["model", "tool"]
    scope: frozenset[str] = frozenset()

    def __post_init__(self):
        if not isinstance(self.scope, frozenset) or not all(
            isinstance(item, str) and item.strip() for item in self.scope
        ):
            raise ValueError("风险范围须为有效业务标识集合")


@dataclass(frozen=True)
class CallRecord:
    """本次调用尚未结清的资源与已确认事实。"""

    ref: CallRef
    reserved: dict[str, int]
    status: str = "reserved"
    usage: TokenUsage = field(default_factory=TokenUsage)
    settled: dict[str, int] = field(default_factory=dict)
    correction: Correction | None = None

    def needs_review(self, reviewed: frozenset[CallRef]) -> bool:
        """本载体已收到但尚未经业务核验的调用，不能据此交付对应范围。"""
        return self.status in ("success", "saved", "executed") and self.ref not in reviewed

    @property
    def pending(self) -> bool:
        """已有外发或无法排除外发，仍未取得确定的完整结果。"""
        return self.status in ("unknown", "sent", "partial")


@dataclass(frozen=True)
class CallLedger:
    """同一执行载体的当前预算和可核对调用。"""

    budget: ExecutionBudget
    calls: dict[str, CallRecord] = field(default_factory=dict)
    rounds: dict[str, Correction] = field(default_factory=dict)
    active: tuple[tuple[int, int], ...] = ()
    source: tuple["Operation", "Carrier"] | None = field(default=None, repr=False)

    def operation_calls(self):
        """沿用当前载体的最新调用，其他载体只读操作快照。"""
        yield from self.calls.values()
        if self.source:
            operation, carrier = self.source
            for key, local in operation.carriers.items():
                if key != carrier:
                    yield from local.calls.values()

    def local(self) -> "CallLedger":
        """载体只保存自身事实。共享层和其他载体计划每次从最新操作重新取得。"""
        layers = self.budget.layers.copy()
        layers.pop("operation")
        return replace(self, budget=replace(self.budget, layers=layers, other_planned={}), source=None)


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
    calls = ledger.calls | {record.ref.call_id: record}
    return CallDecision(record.status, replace(ledger, budget=budget, calls=calls, rounds=rounds))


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


MODEL_RESULTS = frozenset(("rejected", "failed", "rate_limited", "timeout", "success", "late", "saved"))


def record_call(
    ledger: CallLedger, ref: CallRef, event: str, *, approved: bool = False,
    tokens: TokenRequest | None = None, step: str | None = None,
    usage: TokenUsage | None = None, correction: Correction | None = None,
    accepted_risks: tuple[CallRef, ...] = (),
) -> CallDecision:
    """只接受本次尝试的核准，回执只能更新原调用。

    仅定向处理申请附诊断，独立核验、正常分批和技术重发按普通调用计量。
    saved 表示资格有效时完整接收并可靠保存，late 表示失权后才收到的可信事实。
    unverified 无法核实，保留全部占用。accepted_risks 仅解除指定调用的重复风险。
    """
    if ref.kind not in ("model", "tool") or not all(
        isinstance(value, str) and value.strip() for value in (ref.call_id, ref.owner)
    ):
        raise ValueError("须提供调用标识、归属和已知类别")
    record = ledger.calls.get(ref.call_id)
    unmetered = ("prepare", "authorize", "internal_check", "preload", "reuse")
    if event in unmetered or (event == "blocked" and not record):
        return CallDecision("unmetered", ledger)
    if event == "reserve" and not record:
        if ledger.source and ref.call_id in ledger.source[0].owners:
            return CallDecision("wrong_carrier", ledger)
        decision = _reserve(ledger, ref, approved, tokens, step, correction)
        return (CallDecision("duplicate_risk", ledger)
                if decision.reason == "reserved" and _duplicate_risk(ledger, ref, accepted_risks)
                else decision)
    if not record or record.ref != ref:
        return CallDecision("unmatched", ledger)
    decision = _receipt(ledger, record, event)
    if usage is None or event not in MODEL_RESULTS | {"partial", "sent"} or decision.reason == "conflict":
        return decision
    return _usage(decision, ref, usage)


def _duplicate_risk(ledger, ref, accepted):
    """按业务给出的重复风险范围核对。未标范围时不能推断与已标范围独立。"""
    if ref.kind != "model":
        return False
    for record in ledger.operation_calls():
        old = record.ref
        if old.kind != "model" or not record.pending:
            continue
        if old.scope and ref.scope and old.scope.isdisjoint(ref.scope):
            continue
        if not old.scope or not ref.scope or old not in accepted:
            return True
    return False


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
    decision = reserve_budget(ledger.budget, required, step=step, active_call=True)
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
    if event == "unverified":
        return CallDecision("unverified", ledger)
    if event == record.status or event == "reserve" or (event == "sent" and "requests" in record.settled):
        return CallDecision("duplicate", ledger)
    if record.status in ("sent", "partial") and event in MODEL_RESULTS | {"partial"}:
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
    confirmed = MODEL_RESULTS | {"sent", "partial"} if ref.kind == "model" else {"executed"}
    if event in confirmed:
        charged = {"requests" if ref.kind == "model" else "tools": 1}
        if "corrections" in record.reserved:
            charged["corrections"] = 1
        budget = _account(ledger.budget, charged, charged)
        pending = {key: value for key, value in record.reserved.items() if key not in charged}
        return _save(ledger, budget, replace(record, reserved=pending, status=event, settled=charged))
    return CallDecision("conflict", ledger)
