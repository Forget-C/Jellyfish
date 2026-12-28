"""业务提供原生图及输入、反馈适配，共享执行规则裁决受理与结束。"""

from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass, field, replace
from graphlib import CycleError, TopologicalSorter
from typing import Any

from langgraph.graph import StateGraph

from app import agent_execution as ae


@dataclass(frozen=True)
class Workflow:
    """已装配的确定性业务流程，不保存单次执行状态。"""

    name: str
    goal: str
    prepare: Callable[[ae.ExecutionContext], Any]
    _invoke: Callable[..., Any]
    feedback: Callable[[Any], ae.ExecutionFeedback]

    def run(self, context: ae.ExecutionContext, policy: ae.ExecutionPolicy) -> ae.ExecutionDecision:
        """由宿主提供本次授权，业务从图结果汇总核验依据。"""
        accepted = ae.admit(context, policy)
        if accepted.action != "request":
            return accepted
        if context.goal != self.goal:
            return replace(accepted, action="reject", reason="unsupported_goal")
        return ae.verify(accepted, _evaluate(self, context))


def _evaluate(flow: Workflow, context: ae.ExecutionContext, submission=None) -> ae.ExecutionFeedback:
    """仅在受理后执行图，原提交引用随本次调用传递，不进入图状态。"""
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
    # 只检查无条件直连边。条件修正和等待多方汇合由业务图决定。
    fixed = TopologicalSorter()
    for source, target in graph.edges:
        fixed.add(target, source)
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
        catalog[name] = assemble(name, item.goal, graph, prepare=item.prepare, feedback=item.feedback)
    return catalog
