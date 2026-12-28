"""宿主绑定合成调用事实，沿用操作的最新累计与执行进展。"""

from collections.abc import Callable
from dataclasses import dataclass, replace
from threading import Lock

from app import agent_execution as ae


@dataclass(frozen=True)
class Metered:
    """宿主提供申请、全目标反馈和确定性回执来源。"""

    work: ae.WorkRequest
    feedback: ae.ExecutionFeedback
    receive: Callable[[ae.CallRef], tuple[str, ...]]
    assignment: ae.Assignment | None = None


class Meter:
    """同一图内的并行节点共用一次操作，按预占和回执分别更新快照。"""

    def __init__(self, accepted: ae.ExecutionDecision, operation: ae.Operation):
        self.accepted = accepted
        self.operation = operation
        self.history = None
        self._lock = Lock()

    def rules(self):
        """每次申请和最终裁决都读取最新操作。"""
        return ae.ExecutionRules(self.accepted, self.operation.ledger(self.accepted), self.history)

    def perform(self, action: Metered, facts, receipts: list[str]):
        """只向已获预占的动作交付一次申请。"""
        ref = action.work.ref
        with self._lock:
            result = self.rules().decide(facts.eligibility, facts.basis, action.feedback, work=action.work)
            if result.decision.action != "continue" or result.decision.reason != "reserved":
                return result.decision
            if action.assignment:
                # 共享裁决先试算，委派只提交含真实分工与限额的原操作结果。
                reserved = self.operation.record(
                    self.accepted, ref, "reserve", assignment=action.assignment,
                    eligibility=facts.eligibility, tokens=action.work.tokens,
                    step=action.work.step, correction=action.work.correction,
                )
                if reserved.reason != "reserved":
                    return replace(result.decision, action="stop", reason=reserved.reason)
                self.operation = reserved.operation
            else:
                self.operation = self.operation.apply(self.accepted, result.ledger)
            self.history = result.exploration
        events = action.receive(ref)
        with self._lock:
            for event in events:
                if action.assignment:
                    receipt = self.operation.record(self.accepted, ref, event)
                    self.operation = receipt.operation
                else:
                    receipt = self.rules().receipt(ref, event)
                    self.operation = self.operation.apply(self.accepted, receipt.ledger)
                receipts.append(receipt.reason)
        return result.decision
