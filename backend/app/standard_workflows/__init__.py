"""业务提供原生图及输入、反馈适配，共享执行规则裁决受理与结束。"""

from collections.abc import Callable, Iterable, Mapping
from contextvars import ContextVar
from dataclasses import dataclass, field, replace
from graphlib import CycleError, TopologicalSorter
from typing import Any

from langgraph.graph import StateGraph

from app import agent_execution as ae


@dataclass(frozen=True)
class Origin:
    """宿主交接的活动路径与原目标。无提交的独立图不提供操作键。"""

    path: tuple[str, ...]
    key: ae.OperationKey | None
    operation_id: str
    authorized_scope: frozenset[str]

    calls: frozenset[tuple[str, str]] = frozenset()

    def permits(self, context: ae.ExecutionContext) -> bool:
        """调用方向改变不授予新目标或更大的授权范围。"""
        return (self.operation_id == context.operation_id
                and context.authorized_scope <= self.authorized_scope
                and context.scope <= self.authorized_scope
                and (self.key is None or self.key == ae.operation_key(context, self.key.intent)))


_active: ContextVar[Origin | None] = ContextVar("active_workflows", default=None)


def current_origin() -> Origin | None:
    """仅在当前调用内捕获来源，交接时仍需对照可信原提交。"""
    return _active.get()


@dataclass(frozen=True)
class Workflow:
    """已装配的确定性业务流程，不保存单次执行状态。"""

    name: str
    goal: str
    prepare: Callable[[ae.ExecutionContext], Any]
    _invoke: Callable[..., Any]
    feedback: Callable[[Any], ae.ExecutionFeedback]

    calls: frozenset[tuple[str, str]] = frozenset()

    def run(self, context: ae.ExecutionContext, policy: ae.ExecutionPolicy) -> ae.ExecutionDecision:
        """由宿主提供本次授权，业务从图结果汇总核验依据。"""
        if (parent := current_origin()) and self.name in parent.path:
            return ae.ExecutionDecision(context, policy, "reject", "recursive_workflow", frozenset())
        if parent and not parent.permits(context):
            return ae.ExecutionDecision(context, policy, "reject", "origin_mismatch", frozenset())
        if parent and (self.name, self.goal) not in parent.calls:
            return ae.ExecutionDecision(context, policy, "reject", "undeclared_workflow", frozenset())
        accepted = ae.admit(context, policy)
        if accepted.action != "request":
            return accepted
        if context.goal != self.goal:
            return replace(accepted, action="reject", reason="unsupported_goal")
        return ae.verify(accepted, _evaluate(self, context))


def _evaluate(flow: Workflow, context: ae.ExecutionContext, submission=None, *,
              key: ae.OperationKey | None = None, source: Origin | None = None) -> ae.ExecutionFeedback:
    """仅在受理后执行图，原提交引用随本次调用传递，不进入图状态。"""
    parent = current_origin() or source
    origin = (replace(parent, path=(*parent.path, flow.name)) if parent else
              Origin((flow.name,), key, context.operation_id, context.authorized_scope))
    token = _active.set(replace(origin, calls=flow.calls))
    try:
        return _invoke_graph(flow, context, submission)
    finally:
        _active.reset(token)


def _invoke_graph(flow, context, submission):
    try:
        inputs = flow.prepare(context)
    except ValueError as exc:
        raise ValueError(f"{flow.name} 输入无效: {exc}") from exc
    state = flow._invoke(inputs, context=submission)
    return flow.feedback(state)


def assemble(
    name: str, goal: str, graph: StateGraph, *,
    prepare: Callable[[ae.ExecutionContext], Any],
    feedback: Callable[[Any], ae.ExecutionFeedback],
) -> Workflow:
    """原生编译业务图，保留业务自有状态结构。"""
    if not isinstance(name, str) or not name.strip():
        raise ValueError("流程标识不能为空")
    if not isinstance(goal, str) or not goal.strip():
        raise ValueError(f"{name} 目标不能为空")
    for key, adapter in (("prepare", prepare), ("feedback", feedback)):
        if not callable(adapter):
            raise ValueError(f"{name} 缺少 {key} 适配")
    try:
        compiled = graph.compile()
    except ValueError as exc:
        raise ValueError(f"{name} 图定义无效: {exc}") from exc
    # 固定汇合依赖每个来源。条件修正边不构成固定依赖。
    fixed = TopologicalSorter()
    for source, target in graph.edges:
        fixed.add(target, source)
    for sources, target in graph.waiting_edges:
        fixed.add(target, *sources)
    _fixed_order(fixed, name)
    return Workflow(name, goal, prepare, compiled.invoke, feedback)


def _fixed_order(dependencies: TopologicalSorter, location: str) -> tuple[str, ...]:
    try:
        return tuple(dependencies.static_order())
    except CycleError as exc:
        raise ValueError(f"{location} 固定调用循环 {' -> '.join(exc.args[1])}") from exc


@dataclass(frozen=True)
class Definition:
    """所属模块提供具名入口，构图时私有子图直接引用。"""

    name: str
    goal: str
    build: Callable[[Mapping[str, Workflow]], StateGraph]
    prepare: Callable[[ae.ExecutionContext], Any]
    feedback: Callable[[Any], ae.ExecutionFeedback]
    # 仅声明固定跨流程调用的目标标识和期望业务目标。
    calls: Mapping[str, str] = field(default_factory=dict)


def assemble_catalog(definitions: Iterable[Definition]) -> dict[str, Workflow]:
    """按业务标识为当前宿主独立装配。"""
    entries = {}
    for item in definitions:
        if item.name in entries:
            raise ValueError(f"重复流程标识 {item.name}")
        entries[item.name] = item
    dependencies = TopologicalSorter()
    for item in entries.values():
        for target, goal in item.calls.items():
            if target not in entries:
                raise ValueError(f"{item.name} 缺少引用 {target}")
            if entries[target].goal != goal:
                raise ValueError(f"{item.name} 引用 {target} 未声明的目标 {goal}")
        dependencies.add(item.name, *item.calls)

    catalog = {}
    for name in _fixed_order(dependencies, "跨流程"):
        item = entries[name]
        graph = item.build({target: catalog[target] for target in item.calls})
        flow = assemble(name, item.goal, graph, prepare=item.prepare, feedback=item.feedback)
        catalog[name] = replace(flow, calls=frozenset(item.calls.items()))
    return catalog
