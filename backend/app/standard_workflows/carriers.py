"""按宿主核实的提交、累计与任务事实关联确定性流程。"""

from collections.abc import Mapping
from dataclasses import dataclass, replace

from app import agent_execution as ae
from . import Workflow, _evaluate


@dataclass(frozen=True)
class Step:
    """业务核实的步骤与对象成果引用。"""

    name: str
    object_ref: str
    result_ref: str
    task_id: str | None = None


@dataclass(frozen=True)
class Task:
    """宿主已核实的任务状态及成果，状态本身不证明达成。"""

    key: ae.OperationKey
    basis: str
    status: str
    object_ref: str
    result_ref: str


@dataclass(frozen=True)
class Submission:
    """原提交的稳定业务身份，轮次或任务变化不影响其操作归属。"""

    workflow: str
    execution_id: str
    key: ae.OperationKey
    operation_id: str
    basis: str
    steps: tuple[Step, ...]

    def matches(self, flow: Workflow, context: ae.ExecutionContext, operation: ae.Operation) -> bool:
        """核对宿主定位的原提交、实际目标及最新操作归属。"""
        identity = (flow.name, context.goal, context.basis, context.operation_id)
        if identity != (self.workflow, flow.goal, self.basis, self.operation_id):
            return False
        return (operation.operation_id == self.operation_id
                and operation.key == self.key == ae.operation_key(context, self.key.intent)
                and all(step.object_ref in context.scope for step in self.steps))


@dataclass(frozen=True)
class Host:
    """本次宿主提供的可信快照，各索引在当前租户与主体下查回。"""

    submissions: Mapping[str, Submission]
    operations: Mapping[str, ae.Operation]
    tasks: Mapping[str, Task]
    eligibility: ae.Eligibility
    basis: ae.BasisCheck
    next_actor: str


@dataclass(frozen=True)
class Result:
    """公开执行结论及其可核对的来源。"""

    decision: ae.ExecutionDecision
    submission: Submission | None = None
    operation: ae.Operation | None = None
    next_actor: str | None = None
    tasks: tuple[Task, ...] = ()


def execute(
    flow: Workflow, context: ae.ExecutionContext, policy: ae.ExecutionPolicy, host: Host,
    *, request_id: str,
) -> Result:
    """查回原提交，使用当前载体执行确定性核对。"""
    accepted = ae.admit(context, policy)
    if accepted.action != "request":
        return Result(accepted)
    submission = host.submissions.get(request_id)
    operation = host.operations.get(context.operation_id)
    if ((context.carrier == "request" and context.carrier_id != request_id)
            or not submission or not operation or not submission.matches(flow, context, operation)):
        return Result(replace(accepted, action="reject", reason="submission_mismatch"))
    current = ae.check_basis(accepted, "read", host.eligibility, host.basis).decision
    if current.action != "continue":
        return Result(current, next_actor=host.next_actor)
    if current.scope != context.scope:
        return Result(replace(current, action="stop", reason="unauthorized_scope"))
    tasks = []
    for step in submission.steps:
        if step.task_id is None:
            continue
        task = host.tasks.get(step.task_id)
        if (not task or task.key != submission.key or task.basis != context.basis
                or task.object_ref != step.object_ref or task.result_ref != step.result_ref):
            return Result(replace(accepted, action="reject", reason="task_mismatch"))
        tasks.append(task)
    rules = ae.ExecutionRules(accepted, operation.ledger(accepted))
    feedback = _evaluate(flow, context, submission)
    decision = rules.decide(host.eligibility, host.basis, feedback).decision
    done = decision.outcome and decision.outcome.goal_met
    return Result(decision, submission, operation, None if done else host.next_actor, tuple(tasks))
