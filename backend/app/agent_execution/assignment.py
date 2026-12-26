"""业务提供可信的主助手能力和流程编排，专业结论等待业务核验。"""

from dataclasses import dataclass

from .admission import ExecutionContext, ExecutionDecision


@dataclass(frozen=True)
class Assignment:
    """沿委派路径继承权限和预算。路径内每层的限额独立累计。"""

    context: ExecutionContext
    path: tuple[str, ...]
    scope: frozenset[str]
    tools: frozenset[str]
    limits: dict[str, int]
    actions: frozenset[str]
    bounds: tuple[dict[str, int], ...] = ()
    autonomous: bool = False

    @property
    def conclusion(self) -> str:
        """专业协作者不能直接给出任务结束结论。"""
        return "candidate" if self.bounds else "primary"

    @classmethod
    def main(cls, work: ExecutionDecision, agent: str, tools: frozenset[str], *,
             actions=frozenset({"dispatch"})) -> "Assignment":
        """按已受理载体固定主助手的能力。"""
        if (not actions <= {"dispatch", "read", "write", "start_task"}
                or not agent.strip() or work.action != "request"
                or (tools and not work.context.supports_tools)):
            raise ValueError("无效的主助手能力")
        policy = work.policy
        limits = (work.capacity.budget.layers["task"].limits if work.capacity else
                  dict(requests=policy.requests, tools=policy.tools, corrections=policy.corrections))
        return cls(work.context, (agent,), work.scope, frozenset(tools), limits, frozenset(actions))

    def delegate(self, agent: str, *, scope=None, tools=None, limits=None,
                 actions=None, workflow: bool = False) -> "Assignment":
        """仅服务端声明的流程步骤可超出默认自主委派层数。"""
        if not agent.strip() or agent in self.path:
            raise ValueError("无效或循环委派")
        if self.autonomous and workflow is not True:
            raise ValueError("自主委派最多一层")
        scope = self.scope if scope is None else frozenset(scope)
        tools = self.tools if tools is None else frozenset(tools)
        actions = self.actions if actions is None else frozenset(actions)
        if not actions <= self.actions:
            raise ValueError("不可扩大动作权限")
        if not scope or not scope <= self.scope or not tools <= self.tools:
            raise ValueError("不可扩大范围或工具权限")
        bounds = {} if limits is None else limits.copy()
        if any(not isinstance(n, int) or isinstance(n, bool) or n < 0 or n > self.limits.get(key, -1)
               for key, n in bounds.items()):
            raise ValueError("不可扩大委派额度")
        return Assignment(self.context, (*self.path, agent), scope, tools, self.limits | bounds,
                          actions, (*self.bounds, bounds), self.autonomous or workflow is not True)
