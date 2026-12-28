"""服务端按核实的目标查回同一次操作，载体只持有自己的局部累计。"""

from dataclasses import dataclass, field, replace
from typing import TYPE_CHECKING

from .activity import Activity, merge_activity
from .admission import ExecutionContext, ExecutionDecision
from .assignment import Assignment
from .budget import BudgetLayer, ExecutionBudget
from .calls import CallLedger, CallRef, record_call
from .eligibility import Eligibility, check_eligibility
from .work import call_restriction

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
    quota_activity: dict[tuple[Carrier, tuple[str, ...]], tuple[tuple[int, int], ...]] = field(default_factory=dict)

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
        other_planned = {}
        for carrier, ledger in self.carriers.items():
            if carrier == (context.carrier, context.carrier_id):
                continue
            for item in ledger.budget.plan.values():
                for key, amount in item.minimum.items():
                    other_planned[key] = other_planned.get(key, 0) + amount
        budget = replace(local.budget, layers=layers, other_planned=other_planned)
        return replace(local, budget=budget, source=(self, (context.carrier, context.carrier_id)))

    def apply(self, work: ExecutionDecision, ledger: CallLedger) -> "Operation":
        """写回本操作最新快照派生的宿主规则结果。委派调用仍按原分工通过 record 核算。"""
        current = self.ledger(work)
        if ledger.source != current.source:
            raise ValueError("账本归属不匹配或操作已有更新")
        carrier = work.context.carrier, work.context.carrier_id
        if ledger == current and (carrier in self.carriers or not ledger.budget.plan):
            return self
        operation = self
        for key, record in current.calls.items():
            assignment = self.assignments.get(key)
            if assignment and assignment.bounds and ledger.calls.get(key) != record:
                receipt = ledger.calls[key]
                operation = operation.record(work, record.ref, receipt.status, usage=receipt.usage).operation
                if operation.ledger(work).calls[key] != receipt:
                    raise ValueError("委派回执与原调用冲突")
        owners = self.owners | dict.fromkeys(ledger.calls, carrier)
        return replace(operation, total=ledger.budget.layers["operation"], owners=owners,
                       carriers=self.carriers | {carrier: ledger.local()})

    def record_time(
        self, work: ExecutionDecision, *activities: Activity, assignment: Assignment | None = None,
    ) -> "Operation":
        """任务内按并集核算。多条限时委派路径并存时，宿主须明确本段活动归属。"""
        operation = self._time_quotas(work, activities, assignment)
        ledger = operation.ledger(work)
        active = merge_activity(ledger.active, activities)
        if active == ledger.active:
            return operation
        delta = _duration(active) - _duration(ledger.active)
        layers = ledger.budget.layers.copy()
        for name in ("task", "operation"):
            layer = layers[name]
            if "seconds" not in layer.limits:
                raise ValueError("计时须有任务及操作时间上限")
            settled = layer.settled | {"seconds": layer.settled.get("seconds", 0) + delta}
            layers[name] = replace(layer, settled=settled)
        return operation.apply(work, replace(ledger, active=active, budget=replace(ledger.budget, layers=layers)))

    def _time_quotas(self, work, activities, assignment):
        carrier = work.context.carrier, work.context.carrier_id
        quotas = self.quotas.copy()
        if assignment:
            if assignment.context != work.context:
                raise ValueError("委派归属不匹配")
            # 复核可发生在首次调用前，按原分工逐层登记限时额度。
            timed = set()
            for _, key, limits in _quota_paths(carrier, assignment):
                if key in quotas and quotas[key].limits != limits:
                    raise ValueError("委派额度已变化")
                if "seconds" in limits:
                    timed.add(key)
                    quotas.setdefault(key, BudgetLayer(limits))
        else:
            timed = {key for key, layer in quotas.items()
                     if key[0] == carrier and "seconds" in layer.limits}
            if len(timed) > 1:
                raise ValueError("须明确限时委派归属")
        if not timed:
            return self
        intervals = self.quota_activity.copy()
        for key in timed:
            intervals[key] = merge_activity(intervals.get(key, ()), activities)
            layer = quotas[key]
            quotas[key] = replace(layer, settled=layer.settled | {"seconds": _duration(intervals[key])})
        return replace(self, quotas=quotas, quota_activity=intervals)

    def delegated_ledger(self, work: ExecutionDecision, assignment: Assignment) -> CallLedger | None:
        """为试算与实际核算附加同一条委派路径。分工限额已变时不沿用旧额度。"""
        ledger = self.ledger(work)
        carrier = work.context.carrier, work.context.carrier_id
        layers = ledger.budget.layers.copy()
        for depth, key, limits in _quota_paths(carrier, assignment):
            name = f"delegation:{depth}"
            if name in layers:
                raise ValueError("委派层名称冲突")
            layer = self.quotas.get(key, BudgetLayer(limits))
            if layer.limits != limits:
                return None
            layers[name] = layer
        return replace(ledger, budget=replace(ledger.budget, layers=layers))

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
        if event != "reserve":
            assignment = self.assignments.get(ref.call_id)
        if not assignment:
            result = record_call(self.ledger(work), ref, event, **facts)
            return OperationResult(result.reason, self.apply(work, result.ledger), work)
        ledger = self.delegated_ledger(work, assignment)
        if ledger is None:
            return OperationResult("assignment_changed", self, work)
        result = record_call(ledger, ref, event, approved=event == "reserve", **facts)
        if result.ledger == ledger:
            return OperationResult(result.reason, self, work)
        owners = self.owners | {ref.call_id: carrier}
        layers = result.ledger.budget.layers.copy()
        total = layers.pop("operation")
        quotas = self.quotas | {key: layers.pop(f"delegation:{depth}")
                                for depth, key, _ in _quota_paths(carrier, assignment)}
        local = result.ledger.local()
        local = replace(local, budget=replace(local.budget, layers=layers))
        updated = replace(self, total=total, owners=owners, carriers=self.carriers | {carrier: local},
                          quotas=quotas, assignments=self.assignments | {ref.call_id: assignment})
        return OperationResult(result.reason, updated, work)


def _quota_paths(carrier, assignment):
    """计时和调用按同一委派路径逐层累计，第一层是主执行者。"""
    for depth, limits in enumerate(assignment.bounds, 2):
        yield depth, (carrier, assignment.path[:depth]), limits


def _duration(intervals):
    return sum(end - start for start, end in intervals)


def _restriction(work, ref, eligibility, assignment, tool, action, dependencies):
    if work.action == "finish":
        return "terminal"
    if eligibility is None or eligibility.scope != ref.scope:
        return "unverified_scope"
    if (ref.kind == "model" and action != "dispatch") or (assignment and action not in assignment.actions):
        return "action_denied"
    checked = check_eligibility(work, action, eligibility)
    if checked.action != "continue":
        return checked.reason
    restriction = call_restriction(work, ref)
    if restriction:
        return restriction
    return "dependency" if dependencies else _assignment_restriction(work, ref, assignment, tool)


def _assignment_restriction(work, ref, assignment, tool):
    if not assignment or assignment.context != work.context:
        return "wrong_assignment"
    if not ref.scope <= assignment.scope:
        return "unauthorized_scope"
    if ref.kind == "tool" and tool not in assignment.tools:
        return "tool_denied"
    return None
