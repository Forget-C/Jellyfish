"""确定性专业咨询。可信宿主绑定具体问题和材料，不向协作者传递执行上下文。"""

from collections.abc import Callable
from dataclasses import dataclass

from app import agent_execution as ae


@dataclass(frozen=True)
class Request:
    """本次申请的能力，不能覆盖宿主声明。"""

    scope: frozenset[str]
    tools: frozenset[str]
    actions: frozenset[str]
    limits: dict[str, int]


@dataclass(frozen=True)
class Brief:
    """仅交付已筛选的专业任务。"""

    goal: str
    materials: tuple[str, ...]
    tools: frozenset[str]
    actions: frozenset[str]
    exit_condition: str


@dataclass(frozen=True)
class Advice:
    """待业务核实的咨询结果，不代表正式采用。"""

    evidence: tuple[str, ...] = ()
    suggestion: str = ""
    candidate: str = ""
    gaps: tuple[str, ...] = ()


@dataclass(frozen=True)
class Forward:
    """协作者提出的再次自主委派请求。"""

    specialist: str


@dataclass(frozen=True)
class Consultation:
    """宿主按单个对象绑定的只读咨询。"""

    caller: str
    specialist: str
    goal: str
    materials: tuple[str, ...]
    tools: frozenset[str]
    exit_condition: str
    receive: Callable[[Brief], Advice | Forward]

    def consult(self, accepted: ae.ExecutionDecision, request: Request) -> Advice:
        """按当前步骤的已核范围和原受理策略限制自主委派。"""
        if (not isinstance(request.limits, dict) or not request.actions
                or not all(isinstance(items, frozenset)
                           for items in (request.scope, request.tools, request.actions))):
            raise ValueError("invalid_consultation")
        main = ae.Assignment.main(accepted, self.caller, self.tools, actions=frozenset({"read"}))
        assignment = main.delegate(self.specialist, scope=request.scope, tools=request.tools,
                                   actions=request.actions, limits=request.limits)
        brief = Brief(self.goal, self.materials, assignment.tools, assignment.actions, self.exit_condition)
        answer = self.receive(brief)
        if isinstance(answer, Forward):
            assignment.delegate(answer.specialist)
        if not isinstance(answer, Advice):
            raise ValueError("invalid_advice")
        return answer
