"""核对一次有交付价值的申请。"""

from dataclasses import dataclass, replace
from typing import Literal

from .admission import ExecutionDecision
from .budget import check_budget
from .calls import CallLedger, CallRef, record_call
from .corrections import Correction
from .eligibility import Eligibility, check_eligibility
from .tokens import TokenRequest


@dataclass(frozen=True)
class WorkRequest:
    """工具由业务声明可提交候选、独立生效、可接续证据或仅供下一轮推理。

    step 只定位必要计划份额。exploration_step 单独定位探索，未指定问题或步骤时沿用当前步骤。
    """

    ref: CallRef
    step: str | None = None
    tokens: TokenRequest | None = None
    correction: Correction | None = None
    tool_value: Literal["candidate", "effect", "evidence", "inference"] | None = None
    exploration_step: str | None = None


@dataclass(frozen=True)
class WorkDecision:
    """下一动作和后续结算应沿用的进展。"""

    decision: ExecutionDecision
    ledger: CallLedger


def reserve_work(
    accepted: ExecutionDecision, ledger: CallLedger, facts: Eligibility, work: WorkRequest,
    *, pending: CallRef | None = None,
) -> WorkDecision:
    """沿用受理预算及其后续账本，仅 continue 表示本次成功预占。

    pending 指当前已收待验的响应。中断后保存的响应须先经 check_dispatch 重核。
    """
    if accepted.action == "finish":
        return WorkDecision(accepted, ledger)
    if pending is not None:
        return _verify_received(accepted, ledger, facts, pending)
    tool = work.ref.kind == "tool"
    operation = "write" if tool and work.tool_value == "effect" else "dispatch"
    decision = check_eligibility(accepted, operation, facts)
    if decision.action != "continue":
        return WorkDecision(decision, ledger)
    if tool and work.tool_value not in ("candidate", "effect", "evidence", "inference"):
        return WorkDecision(replace(decision, action="stop", reason="unknown_tool_value"), ledger)
    result = record_call(
        ledger, work.ref, "reserve", approved=True, step=work.step,
        tokens=work.tokens, correction=work.correction,
    )
    if tool and work.tool_value == "inference" and result.reason == "reserved":
        # 试算后续推理，若无望则连本次工具预占也不提交。
        followup = check_budget(result.ledger.budget, {"requests": 1})
        if followup.reason != "allow":
            action = "verify" if followup.reason == "verify" else "stop"
            return WorkDecision(replace(
                decision, action=action, reason="no_followup",
                capacity=replace(followup, budget=ledger.budget),
            ), ledger)
    action = {"reserved": "continue", "verify": "verify"}.get(result.reason, "stop")
    return WorkDecision(
        replace(decision, action=action, reason=result.reason, capacity=result.capacity),
        result.ledger,
    )


def _verify_received(accepted, ledger, facts, pending):
    decision = check_eligibility(accepted, "read", facts)
    if decision.action != "continue":
        return WorkDecision(decision, ledger)
    record = ledger.calls.get(pending.call_id)
    if not record or record.ref != pending or record.status not in ("success", "executed"):
        return WorkDecision(replace(decision, action="stop", reason="unmatched"), ledger)
    current = replace(decision, action="verify", reason="received", capacity=check_budget(ledger.budget, {}))
    return WorkDecision(current, ledger)
