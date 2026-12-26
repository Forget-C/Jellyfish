"""一次批准只调整一份预算。"""

from dataclasses import dataclass, replace

from .admission import ExecutionDecision
from .budget import BudgetDecision, check_budget
from .operations import Carrier, Operation


@dataclass(frozen=True)
class BudgetApproval:
    """宿主核实的完整批准事实。carrier 为空表示操作总预算。"""

    approval_id: str
    operation_id: str
    carrier: Carrier | None
    resource: str
    amount: int
    verified: bool
    approved: bool
    current: bool


@dataclass(frozen=True)
class ExtensionResult:
    """额度变化与工作决定分开，继续执行仍须另行核对。"""

    reason: str
    operation: Operation
    work: ExecutionDecision
    capacity: BudgetDecision


def extend_budget(
    operation: Operation, work: ExecutionDecision, approval: BudgetApproval, required: dict[str, int],
    *, step: str | None = None,
) -> ExtensionResult:
    """核对单次增量后重新查看整个申请及其必要预留。"""
    ledger = operation.ledger(work)
    scope = "operation" if approval.carrier is None else "task"
    layer = ledger.budget.layers[scope]
    reason = _review(operation, work, approval, layer)
    if reason == "extended":
        key = approval.resource
        increments = layer.increments | {key: layer.increments.get(key, 0) + approval.amount}
        updated = replace(layer, increments=increments)
        if scope == "operation":
            operation = replace(operation, total=updated)
        else:
            layers = ledger.budget.layers | {"task": updated}
            operation = operation.apply(work, replace(ledger, budget=replace(ledger.budget, layers=layers)))
        operation = replace(operation, approvals=operation.approvals | {approval.approval_id: approval})
    capacity = check_budget(operation.ledger(work).budget, required, step=step)
    return ExtensionResult(reason, operation, work, capacity)


def _review(operation, work, approval, layer):
    if approval.verified is not True or approval.approved is not True or approval.current is not True:
        return "unapproved"
    key = approval.resource
    valid_amount = isinstance(approval.amount, int) and not isinstance(approval.amount, bool)
    if (not isinstance(approval.approval_id, str) or not approval.approval_id.strip()
            or not isinstance(key, str) or not valid_amount or approval.amount <= 0):
        return "invalid_approval"
    carrier = work.context.carrier, work.context.carrier_id
    if approval.operation_id != operation.operation_id or approval.carrier not in (None, carrier):
        return "wrong_scope"
    previous = operation.approvals.get(approval.approval_id)
    if previous:
        return "replayed" if approval == previous else "conflict"
    if key not in layer.limits or key not in layer.extendable:
        return "fixed_resource"
    return _check_limits(work, approval, layer)


def _check_limits(work, approval, layer):
    key = approval.resource
    proposed = layer.limits[key] + layer.increments.get(key, 0) + approval.amount
    if proposed > layer.hard.get(key, proposed):
        return "hard_limit"
    if approval.carrier and key in ("requests", "tools", "corrections"):
        if not work.policy or proposed > getattr(work.policy, key):
            return "hard_limit"
    return "extended"
