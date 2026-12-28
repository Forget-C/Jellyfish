"""确定性专业咨询。可信宿主绑定具体问题和材料，不向协作者传递执行上下文。"""

from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Literal

from app import agent_execution as ae
from .materials import Step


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


@dataclass(frozen=True)
class SpecialistBrief:
    """专业步骤只接收本次材料，交回指定种类的意见即退出。"""

    goal: str
    materials: tuple[str, ...]
    tools: frozenset[str]
    actions: frozenset[str]
    output: Literal["candidate", "suggestion", "evidence", "gaps"]


@dataclass(frozen=True)
class Specialist:
    """宿主预声明实际专业关系。首位专业执行者直接使用原受理，无额外主助手。"""

    name: str
    goal: str
    materials: tuple[str, ...]
    tools: frozenset[str]
    actions: frozenset[str]
    output: Literal["candidate", "suggestion", "evidence", "gaps"]
    receive: Callable[[SpecialistBrief], Advice]
    parent: Step | None = None
    limits: dict[str, int] = field(default_factory=dict)

    @property
    def kind(self) -> str:
        """有写权限的专业步骤必须先核对编辑资格。"""
        return "write" if "write" in self.actions else "read"

    def deliver(self, accepted, assignments):
        """核实本次输出后才允许下游专业步骤使用该关系。"""
        assignment = self._assign(accepted, assignments)
        brief = SpecialistBrief(self.goal, self.materials, assignment.tools, assignment.actions, self.output)
        answer = self.receive(brief)
        if not isinstance(answer, Advice) or {k for k, v in vars(answer).items() if v} != {self.output}:
            raise ValueError("invalid_advice")
        return answer, assignment

    def _assign(self, accepted, assignments):
        """仅由已执行的上游专业步骤沿声明关系交付。"""
        if (not self.actions or not self.actions <= {"read", "write"}
                or self.output not in vars(Advice())
                or (self.parent is None and self.limits)):
            raise ValueError("invalid_specialist")
        if self.parent is None:
            return ae.Assignment.main(accepted, self.name, self.tools, actions=self.actions)
        parent = assignments.get(self.parent)
        if parent is None:
            raise ValueError("missing_specialist")
        return parent.delegate(self.name, scope=accepted.scope, tools=self.tools,
                               actions=self.actions, limits=self.limits, workflow=True)
