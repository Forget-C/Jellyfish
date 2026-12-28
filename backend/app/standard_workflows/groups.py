"""按业务给出的相容条件组织同一请求中的独立目标。"""

from dataclasses import dataclass

from app import agent_execution as ae
from . import Workflow
from .carriers import Host, Result, execute


@dataclass(frozen=True)
class Goal:
    """宿主按目标定位提交与累计，提供可共享上下文的业务标识。"""

    flow: Workflow
    context: ae.ExecutionContext
    policy: ae.ExecutionPolicy
    host: Host
    related: str
    separate: str | None = None


@dataclass(frozen=True)
class Group:
    """可独立办理的请求部分，按输入顺序逐目标复核，保留原操作归属。"""

    request_id: str
    goals: tuple[Goal, ...]

    def execute(self) -> tuple[Result, ...]:
        """仅执行本组，不创建任务或转移预算。"""
        return tuple(execute(goal.flow, goal.context, goal.policy, goal.host,
                             request_id=self.request_id) for goal in self.goals)


def group_request(request_id: str, goals: tuple[Goal, ...]) -> tuple[Group, ...]:
    """返回宿主可分别受理的工作组。"""
    batches: list[list[Goal]] = []
    operations = set()
    intents = set()
    previous = None
    for goal in goals:
        operation_id = goal.context.operation_id
        submission = goal.host.submissions.get(request_id)
        if operation_id in operations or (submission and submission.key in intents):
            raise ValueError(f"操作归属重复 {operation_id}")
        operations.add(operation_id)
        if submission:
            intents.add(submission.key)
        key = _shared_context(request_id, goal)
        if key is None or key != previous:
            batches.append([])
        batches[-1].append(goal)
        previous = key
    return tuple(Group(request_id, tuple(batch)) for batch in batches)


def _shared_context(request_id: str, goal: Goal) -> tuple[str, ...] | None:
    ctx, host = goal.context, goal.host
    submission = host.submissions.get(request_id)
    operation = host.operations.get(ctx.operation_id)
    if (goal.separate is not None or not goal.related.strip() or not submission
            or not operation or not submission.matches(goal.flow, ctx, operation)):
        return None
    admission = ae.admit(ctx, goal.policy)
    if admission.action != "request":
        return None
    read = ae.check_basis(admission, "read", host.eligibility, host.basis).decision
    if read.action != "continue" or read.scope != ctx.scope:
        return None
    return submission.key.tenant, submission.key.user, goal.related, ctx.basis
