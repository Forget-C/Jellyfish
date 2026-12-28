"""业务提供原生图及输入、反馈适配，共享执行规则裁决受理与结束。"""

from collections.abc import Callable
from dataclasses import dataclass, replace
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
    state = flow._invoke(flow.prepare(context), context=submission)
    return flow.feedback(state)


def assemble(
    name: str, goal: str, graph: StateGraph, *,
    prepare: Callable[[ae.ExecutionContext], Any],
    feedback: Callable[[Any], ae.ExecutionFeedback],
) -> Workflow:
    """原生编译业务图，保留业务自有状态结构。"""
    return Workflow(name, goal, prepare, graph.compile().invoke, feedback)
