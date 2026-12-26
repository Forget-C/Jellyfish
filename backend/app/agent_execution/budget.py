"""按一次完整申请核对所有适用额度。"""

from dataclasses import dataclass, field, replace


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


@dataclass(frozen=True)
class ExecutionBudget:
    """任务和操作共享的本次申请依据。"""

    layers: dict[str, BudgetLayer]
    model: dict[str, int] = field(default_factory=dict)


@dataclass(frozen=True)
class CapacityCheck:
    """申请前的容量。确定不足时缺口按释放全部在途后的余额计算。"""

    limit: int
    settled: int
    reserved: int
    remaining: int
    reason: str
    gap: int


@dataclass(frozen=True)
class BudgetDecision:
    """各层资源的核对明细与下一次申请应沿用的预算。"""

    reason: str
    checks: dict[tuple[str, str], CapacityCheck]
    budget: ExecutionBudget


RESOURCES = frozenset(("requests", "tools", "corrections", "seconds", "input", "output"))


def _validate_units(values: dict[str, int]) -> None:
    if not values.keys() <= RESOURCES or any(
        not isinstance(value, int) or isinstance(value, bool) or value < 0 for value in values.values()
    ):
        raise ValueError("仅接受已知资源的非负整数额度")


def _validate_request(budget: ExecutionBudget, required: dict[str, int]) -> None:
    _validate_units(required)
    _validate_units(budget.model)
    if "model" in budget.layers:
        raise ValueError("模型能力仅按单次核对")
    for scope in ("task", "operation"):
        if scope not in budget.layers or not required.keys() <= budget.layers[scope].limits.keys():
            raise ValueError("申请须有对应的任务与操作上限")
    for layer in budget.layers.values():
        _validate_units(layer.limits)
        for values in (layer.settled, layer.reserved, layer.hard):
            _validate_units(values)
            if not values.keys() <= layer.limits.keys():
                raise ValueError("累计量和硬限制须对应本层资源")


def check_budget(budget: ExecutionBudget, required: dict[str, int]) -> BudgetDecision:
    """只读核对各累计层和模型单次能力。"""
    _validate_request(budget, required)
    checks = {}
    for scope, layer in (budget.layers | {"model": BudgetLayer(budget.model)}).items():
        limits = {key: min(value, layer.hard.get(key, value)) for key, value in layer.limits.items()}
        needs = {key: amount for key, amount in required.items() if key in limits}
        view = effective_capacity(limits, layer.settled, layer.reserved, needs)
        for key, reason in view["decision"].items():
            available = view["remaining"][key]
            base = view["balance"][key] if reason == "exhausted" else available
            checks[scope, key] = CapacityCheck(
                limits[key], layer.settled.get(key, 0), layer.reserved.get(key, 0),
                available, reason, max(0, required[key] - base),
            )
    reasons = {check.reason for check in checks.values()}
    for reason in ("exhausted", "verify"):
        if reason in reasons:
            return BudgetDecision(reason, checks, budget)
    return BudgetDecision("allow", checks, budget)


def reserve_budget(budget: ExecutionBudget, required: dict[str, int]) -> BudgetDecision:
    """全部层级允许时才将整笔需求计入实际占用。"""
    decision = check_budget(budget, required)
    if decision.reason != "allow":
        return decision
    updated = {}
    for scope, layer in budget.layers.items():
        reserved = layer.reserved.copy()
        for key, amount in required.items():
            if key in layer.limits:
                reserved[key] = reserved.get(key, 0) + amount
        updated[scope] = replace(layer, reserved=reserved)
    return replace(decision, budget=replace(budget, layers=updated))
