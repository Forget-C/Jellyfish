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
        operation = replace(operation, approvals=operation.approvals | {approval.approval_id: approval})
        if scope == "operation":
            operation = replace(operation, total=updated)
        else:
            layers = ledger.budget.layers | {"task": updated}
            del layers["operation"]
            local = replace(ledger, budget=replace(ledger.budget, layers=layers))
            operation = replace(operation, carriers=operation.carriers | {approval.carrier: local})
    capacity = check_budget(operation.ledger(work).budget, required, step=step)
    return ExtensionResult(reason, operation, work, capacity)


def _review(operation, work, approval, layer):
    if approval.verified is not True or approval.approved is not True or approval.current is not True:
        return "unapproved"
    key = approval.resource
    if (not isinstance(approval.approval_id, str) or not approval.approval_id.strip()
            or not isinstance(key, str) or type(approval.amount) is not int or approval.amount <= 0):
        return "invalid_approval"
    previous = operation.approvals.get(approval.approval_id)
    if previous:
        return "replayed" if approval == previous else "conflict"
    carrier = work.context.carrier, work.context.carrier_id
    if approval.operation_id != operation.operation_id or approval.carrier not in (None, carrier):
        return "wrong_scope"
    if key not in layer.limits or key not in layer.extendable:
        return "fixed_resource"
    proposed = layer.limits[key] + layer.increments.get(key, 0) + approval.amount
    if proposed > layer.hard.get(key, proposed):
        return "hard_limit"
    if approval.carrier and key in ("requests", "tools", "corrections"):
        if not work.policy or proposed > getattr(work.policy, key):
            return "hard_limit"
    return "extended"
