"""服务端按核实的目标查回同一次操作，载体只持有自己的局部累计。"""

from dataclasses import dataclass, field, replace
from typing import TYPE_CHECKING

from .activity import Activity, merge_activity
from .admission import ExecutionContext, ExecutionDecision
from .assignment import Assignment
from .budget import BudgetLayer, ExecutionBudget
from .calls import CallLedger, CallRef, record_call
from .eligibility import Eligibility, check_eligibility

if TYPE_CHECKING:
    from .extension import BudgetApproval


@dataclass(frozen=True)
class OperationKey:
    """在同一主体下区分独立目标。"""

    tenant: str
    user: str
    goal: str
    scope: frozenset[str]
    intent: str


def operation_key(context: ExecutionContext, intent: str) -> OperationKey:
    """业务提供已归一的目标范围与实际意图，在分配操作标识前查重。"""
    if not isinstance(intent, str) or not intent.strip():
        raise ValueError("缺少核实的操作意图")
    principal = context.principal
    return OperationKey(principal.membership.tenant_id, principal.user.user_id,
                        context.goal, context.scope, intent)


Carrier = tuple[str, str]


@dataclass(frozen=True)
class OperationResult:
    """沿用原受理与进展，返回本次核算后的操作。"""

    reason: str
    operation: "Operation"
    work: ExecutionDecision


@dataclass(frozen=True)
class Operation:
    """由业务查回的同一次操作。每次申请或回执后须沿用返回的新值。"""

    key: OperationKey
    operation_id: str
    total: BudgetLayer
    carriers: dict[Carrier, CallLedger] = field(default_factory=dict)
    owners: dict[str, Carrier] = field(default_factory=dict)
    assignments: dict[str, Assignment] = field(default_factory=dict)
    quotas: dict[tuple[Carrier, tuple[str, ...]], BudgetLayer] = field(default_factory=dict)
    approvals: dict[str, "BudgetApproval"] = field(default_factory=dict)

    def ledger(self, work: ExecutionDecision) -> CallLedger:
        """组装当前载体与最新操作层。直接执行以轮次或请求作为 task 层。"""
        context = work.context
        if (context.operation_id != self.operation_id
                or operation_key(context, self.key.intent) != self.key):
            raise ValueError("操作归属不匹配")
        local = self.carriers.get((context.carrier, context.carrier_id))
        if not local:
            policy = work.policy
            if work.capacity:
                local = CallLedger(work.capacity.budget)
            else:
                limits = dict(requests=policy.requests, tools=policy.tools,
                              corrections=policy.corrections)
                local = CallLedger(ExecutionBudget({"task": BudgetLayer(limits)}))
        layers = local.budget.layers | {"operation": self.total}
        return replace(local, budget=replace(local.budget, layers=layers))

    def record_time(self, work: ExecutionDecision, *activities: Activity) -> "Operation":
        """仅结算本载体新增的活跃时间，不改变已发生的其他消耗。"""
        ledger = self.ledger(work)
        active = merge_activity(ledger.active, activities)
        if active == ledger.active:
            return self
        delta = sum(b - a for a, b in active) - sum(b - a for a, b in ledger.active)
        layers = ledger.budget.layers.copy()
        for name in ("task", "operation"):
            layer = layers[name]
            if "seconds" not in layer.limits:
                raise ValueError("计时须有任务及操作时间上限")
            settled = layer.settled | {"seconds": layer.settled.get("seconds", 0) + delta}
            layers[name] = replace(layer, settled=settled)
        total = layers.pop("operation")
        local = replace(ledger, active=active, budget=replace(ledger.budget, layers=layers))
        carrier = work.context.carrier, work.context.carrier_id
        return replace(self, total=total, carriers=self.carriers | {carrier: local})

    def record(
        self, work: ExecutionDecision, ref: CallRef, event: str, *,
        eligibility: Eligibility | None = None, assignment: Assignment | None = None,
        tool: str | None = None, action: str = "dispatch",
        dependencies: frozenset[str] = frozenset(), **facts,
    ) -> OperationResult:
        """新申请需要当前资格和服务端分工。回执按原分工核算，不接受换人转账。"""
        context = work.context
        carrier = context.carrier, context.carrier_id
        if self.owners.get(ref.call_id, carrier) != carrier:
            return OperationResult("wrong_carrier", self, work)
        if event == "reserve":
            reason = _restriction(work, ref, eligibility, assignment, tool, action, dependencies)
            if reason:
                return OperationResult(reason, self, work)
        assignment = self.assignments.get(ref.call_id, assignment)
        ledger = self.ledger(work)
        if not assignment:
            return OperationResult("unmatched", self, work)
        # 只在原子申请内合看其他载体的未决风险，不让它们进入本地回执或修正历史。
        if event == "reserve":
            calls = {k: v for item in self.carriers.values() for k, v in item.calls.items()
                     if v.ref.kind == "model" and v.status in ("sent", "unknown", "partial")}
            ledger = replace(ledger, calls=calls | ledger.calls)
        layers = ledger.budget.layers.copy()
        paths = {}
        for depth, limits in enumerate(assignment.bounds, 2):
            name = f"delegation:{depth}"
            if name in layers:
                raise ValueError("委派层名称冲突")
            key = carrier, assignment.path[:depth]
            paths[name] = key
            layer = self.quotas.get(key, BudgetLayer(limits))
            if layer.limits != limits:
                return OperationResult("assignment_changed", self, work)
            layers[name] = layer
        ledger = replace(ledger, budget=replace(ledger.budget, layers=layers))
        result = record_call(ledger, ref, event, approved=event == "reserve", **facts)
        if result.ledger == ledger:
            return OperationResult(result.reason, self, work)
        owners = self.owners | {ref.call_id: carrier}
        layers = result.ledger.budget.layers.copy()
        total = layers.pop("operation")
        quotas = self.quotas | {key: layers.pop(name) for name, key in paths.items()}
        local = replace(result.ledger, budget=replace(result.ledger.budget, layers=layers),
                        calls={k: v for k, v in result.ledger.calls.items() if owners[k] == carrier})
        updated = replace(self, total=total, owners=owners, carriers=self.carriers | {carrier: local},
                          quotas=quotas, assignments=self.assignments | {ref.call_id: assignment})
        return OperationResult(result.reason, updated, work)


def _restriction(work, ref, eligibility, assignment, tool, action, dependencies):
    if work.action == "finish":
        return "terminal"
    if eligibility is None or eligibility.scope != ref.scope:
        return "unverified_scope"
    if assignment and action not in assignment.actions:
        return "action_denied"
    checked = check_eligibility(work, action, eligibility)
    if checked.action != "continue":
        return checked.reason
    if work.context.claim_id and ref.owner != work.context.claim_id:
        return "claim_expired"
    return "dependency" if dependencies else _assignment_restriction(work, ref, assignment, tool)


def _assignment_restriction(work, ref, assignment, tool):
    if not assignment or assignment.context != work.context:
        return "wrong_assignment"
    if not ref.scope <= assignment.scope:
        return "unauthorized_scope"
    if ref.kind == "tool" and tool not in assignment.tools:
        return "tool_denied"
    return None
