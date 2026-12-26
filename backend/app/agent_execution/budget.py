"""按一次完整申请核对所有适用额度。"""

from dataclasses import dataclass, field, replace
from graphlib import TopologicalSorter


def effective_capacity(limits, settled, reserved, required):
    """按资源独立判断下一步。预留释放后可能足够时，先核实在途工作。"""
    balance = {key: max(0, limit - settled.get(key, 0)) for key, limit in limits.items()}
    remaining = {key: max(0, amount - reserved.get(key, 0)) for key, amount in balance.items()}
    decision = {}
    for key, need in required.items():
        decision[key] = ('allow' if remaining[key] >= need else
                         'verify' if balance[key] >= need else 'exhausted')
    return dict(balance=balance, remaining=remaining, decision=decision)


@dataclass(frozen=True)
class BudgetLayer:
    """单层累计上限、已结算量和实际占用。"""

    limits: dict[str, int]
    settled: dict[str, int] = field(default_factory=dict)
    reserved: dict[str, int] = field(default_factory=dict)
    hard: dict[str, int] = field(default_factory=dict)
    extendable: frozenset[str] = frozenset()
    increments: dict[str, int] = field(default_factory=dict)

    def effective_limits(self) -> dict[str, int]:
        """原始额度叠加批准量，仍服从硬限制。"""
        limits = {key: value + self.increments.get(key, 0) for key, value in self.limits.items()}
        return {key: min(value, self.hard.get(key, value)) for key, value in limits.items()}


@dataclass(frozen=True)
class NecessaryStep:
    """业务声明的一次必要动作及其最低需求。"""

    minimum: dict[str, int]
    kind: str = "target"
    dependencies: frozenset[str] = frozenset()


@dataclass(frozen=True)
class ExecutionBudget:
    """任务和操作共享的本次申请依据。"""

    layers: dict[str, BudgetLayer]
    model: dict[str, int] = field(default_factory=dict)
    plan: dict[str, NecessaryStep] = field(default_factory=dict)
    other_planned: dict[str, int] = field(default_factory=dict)


@dataclass(frozen=True)
class CapacityCheck:
    """申请前的容量。确定不足时缺口按释放全部在途后的余额计算。"""

    limit: int
    settled: int
    reserved: int
    remaining: int
    reason: str
    gap: int
    planned: int = 0


@dataclass(frozen=True)
class BudgetDecision:
    """各层资源的核对明细与下一次申请应沿用的预算。"""

    reason: str
    checks: dict[tuple[str, str], CapacityCheck]
    budget: ExecutionBudget


PRIORITIES = ("safety", "review", "target", "independent")
RESOURCES = frozenset(("requests", "tools", "corrections", "seconds", "input", "output"))


def _validate_units(values: dict[str, int]) -> None:
    if not values.keys() <= RESOURCES or any(
        not isinstance(value, int) or isinstance(value, bool) or value < 0 for value in values.values()
    ):
        raise ValueError("仅接受已知资源的非负整数额度")


def _validate_request(budget: ExecutionBudget, required: dict[str, int]) -> None:
    _validate_units(required)
    _validate_units(budget.model)
    _validate_units(budget.other_planned)
    if "model" in budget.layers:
        raise ValueError("模型能力仅按单次核对")
    for scope in ("task", "operation"):
        if scope not in budget.layers or not required.keys() <= budget.layers[scope].limits.keys():
            raise ValueError("申请须有对应的任务与操作上限")
    for layer in budget.layers.values():
        _validate_units(layer.limits)
        for values in (layer.settled, layer.reserved, layer.hard, layer.increments):
            _validate_units(values)
            if not values.keys() <= layer.limits.keys():
                raise ValueError("累计量和硬限制须对应本层资源")


def plan_budget(budget: ExecutionBudget, plan: dict[str, NecessaryStep]) -> BudgetDecision:
    """按当前仍必要的完整清单重算计划，不改变任何实际占用。"""
    return check_budget(replace(budget, plan=plan.copy()), {})


def _protected_steps(plan: dict[str, NecessaryStep], step: str | None) -> set[str]:
    """前置工作继承所支撑步骤的优先级。开始前置调用本身不解除依赖。"""
    protected = set()
    for kind in PRIORITIES:
        pending = {name for name, item in plan.items() if item.kind == kind}
        while pending:
            name = pending.pop()
            if name in protected or name not in plan:
                continue
            protected.add(name)
            pending.update(plan[name].dependencies)
        if step in protected:
            return protected - {step}
    return protected


def check_budget(
    budget: ExecutionBudget, required: dict[str, int], *, step: str | None = None,
) -> BudgetDecision:
    """只读核对各累计层和模型单次能力。"""
    _validate_request(budget, required)
    for name, item in budget.plan.items():
        if (item.kind not in PRIORITIES or not isinstance(item.dependencies, frozenset)
                or not all(isinstance(key, str) and key.strip() for key in (name, *item.dependencies))):
            raise ValueError("无效的必要工作或依赖")
        _validate_request(budget, item.minimum)
    TopologicalSorter({key: item.dependencies for key, item in budget.plan.items()}).prepare()
    if step is not None and (step not in budget.plan or any(
        required.get(key, 0) < amount for key, amount in budget.plan[step].minimum.items()
    )):
        raise ValueError("申请须覆盖对应必要步骤的最低需求")
    if step is not None and budget.plan[step].dependencies:
        return BudgetDecision("dependency", {}, budget)
    planned, peak = _plan_requirements(budget.plan, step, required)
    return _check_layers(budget, required, planned, peak)


def _plan_requirements(plan, step, required):
    """累计层按总量保护，模型只需容纳最大的单次调用。"""
    protected_names = _protected_steps(plan, step)
    planned = {}
    peak = required.copy()
    for name, item in plan.items():
        if name not in protected_names:
            continue
        for key, amount in item.minimum.items():
            peak[key] = max(peak.get(key, 0), amount)
            planned[key] = planned.get(key, 0) + amount
    return planned, peak


def _check_layers(budget, required, planned, peak):
    checks = {}
    for scope, layer in (budget.layers | {"model": BudgetLayer(budget.model)}).items():
        limits = layer.effective_limits()
        protected = {} if scope == "model" else planned
        if scope == "operation":
            protected = {key: planned.get(key, 0) + budget.other_planned.get(key, 0)
                         for key in planned.keys() | budget.other_planned.keys()}
        needs = {key: required.get(key, 0) + protected.get(key, 0)
                 for key in (required.keys() | protected.keys()) & limits.keys()}
        if scope == "model":
            needs = {key: peak[key] for key in peak.keys() & limits.keys()}
        view = effective_capacity(limits, layer.settled, layer.reserved, needs)
        for key, reason in view["decision"].items():
            available = view["remaining"][key]
            base = view["balance"][key] if reason == "exhausted" else available
            held = protected.get(key, 0)
            if reason == "exhausted" and 0 < held <= base and required.get(key, 0) <= base:
                reason = "protected"
            checks[scope, key] = CapacityCheck(
                limits[key], layer.settled.get(key, 0), layer.reserved.get(key, 0),
                max(0, available - held), reason, max(0, needs[key] - base), held,
            )
    reasons = {check.reason for check in checks.values()}
    for reason in ("exhausted", "protected", "verify"):
        if reason in reasons:
            return BudgetDecision(reason, checks, budget)
    return BudgetDecision("allow", checks, budget)


def reserve_budget(
    budget: ExecutionBudget, required: dict[str, int], *, step: str | None = None,
    active_call: bool = False,
) -> BudgetDecision:
    """活跃调用须有正时间余量。并行调用不各自占时，另按载体的实际区间结算。"""
    needs = required
    if active_call and any("seconds" in layer.limits for layer in budget.layers.values()):
        _validate_units(required)
        planned = budget.plan.get(step)
        minimum = planned.minimum.get("seconds", 0) if planned else 0
        needs = required | {"seconds": max(1, minimum, required.get("seconds", 0))}
    decision = check_budget(budget, needs, step=step)
    if decision.reason != "allow":
        return decision
    updated = {}
    for scope, layer in budget.layers.items():
        reserved = layer.reserved.copy()
        for key, amount in required.items():
            if key in layer.limits:
                reserved[key] = reserved.get(key, 0) + amount
        updated[scope] = replace(layer, reserved=reserved)
    plan = budget.plan.copy()
    plan.pop(step, None)
    return replace(decision, budget=replace(budget, layers=updated, plan=plan))
