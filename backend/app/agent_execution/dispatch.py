"""中断后的原调用核实，所有动作均不授权新外发。"""

from dataclasses import dataclass

from .calls import CallLedger, CallRef


@dataclass(frozen=True)
class DispatchDecision:
    """仅适用于原调用覆盖的工作。"""

    action: str
    reason: str
    scope: frozenset[str]


def check_dispatch(
    ledger: CallLedger, ref: CallRef, *, can_lookup: bool = False,
    eligible: bool = False, basis_current: bool = False,
) -> DispatchDecision:
    """核对原请求，lookup 只允许查回已有事实。"""
    record = ledger.calls.get(ref.call_id)
    if not record or record.ref != ref or ref.kind != "model":
        return DispatchDecision("hold", "unmatched", ref.scope)
    status = record.status
    action = "hold"
    if status == "late":
        action = "account_only"
    elif status == "saved":
        action = "verify_response" if eligible is True and basis_current is True else "recheck"
    elif status == "unsent":
        action = "reapply"
    elif status in ("sent", "partial", "unknown") and can_lookup is True:
        action = "lookup"
    return DispatchDecision(action, status, ref.scope)
