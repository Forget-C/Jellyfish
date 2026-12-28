"""按宿主核实的提交、累计与任务事实关联确定性流程。"""

from collections.abc import Callable, Mapping
from dataclasses import dataclass, field, replace
from typing import Literal

from app import agent_execution as ae
from . import Origin, Workflow, _evaluate, current_origin
from .metering import Meter, Metered
from .consultation import Advice, Consultation, Request


@dataclass(frozen=True)
class Source:
    """由业务固定的来源。位置精确标识获准片段，全文也须单独声明。"""

    object_ref: str
    owner: str
    revision: str
    basis: str
    location: str


@dataclass(frozen=True)
class Material:
    """宿主按实际来源查回元数据，延迟加载该固定位置的正文。"""

    source: Source
    load: Callable[[], str]
    kind: str = "source"
    origin: ae.ExecutionContext | None = None
    adoption: ae.AdoptionReceipt | None = None

    def rejection(self, purpose: str) -> str | None:
        """业务按固定来源查回原载体及回执。复用不构成本操作的新采用。"""
        if self.kind == purpose and purpose in {"source", "check", "progress", "execution_receipt", "todo"}:
            return None
        if self.kind == "candidate" and purpose == "collaboration":
            return None
        if self.kind not in {"candidate", "formal"} or purpose != "formal":
            return "purpose_mismatch"
        origin, receipt = self.origin, self.adoption
        if not origin or not isinstance(receipt, ae.AdoptionReceipt):
            return "adoption_required"
        if (receipt.scope != self.source.object_ref or receipt.scope not in origin.scope
                or self.source.basis != origin.basis or not receipt.matches(origin, self.source.revision)):
            return "adoption_required"
        return None


@dataclass(frozen=True)
class MaterialUse:
    """本次实际读取的原始资料及获准用途。"""

    source: Source
    kind: str
    purpose: str
    adoption: ae.AdoptionReceipt | None


@dataclass(frozen=True)
class Step:
    """业务核实的步骤与对象成果引用。"""

    name: str
    object_ref: str
    result_ref: str
    task_id: str | None = None
    source: Source | None = None
    purpose: str = "source"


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
    origin: Origin | None = None

    def matches(self, flow: Workflow, context: ae.ExecutionContext, operation: ae.Operation) -> bool:
        """核对宿主定位的原提交、实际目标及最新操作归属。"""
        identity = (flow.name, context.goal, context.basis, context.operation_id)
        if identity != (self.workflow, flow.goal, self.basis, self.operation_id):
            return False
        return (operation.operation_id == self.operation_id
                and operation.key == self.key == ae.operation_key(context, self.key.intent)
                and all(step.object_ref in context.scope for step in self.steps))


@dataclass(frozen=True)
class Action:
    """宿主绑定到固定步骤的确定性操作，不承担工具或模型调用。"""

    kind: Literal["read", "write", "start_task"]
    receive: Callable[[Step], str]


@dataclass(frozen=True)
class Facts:
    """宿主按当前步骤查回的实际资格和依据。"""

    eligibility: ae.Eligibility
    basis: ae.BasisCheck
    paused: bool = False
    operation: ae.Operation | None = None


@dataclass(frozen=True)
class Host:
    """本次宿主提供的可信快照，各索引在当前租户与主体下查回。"""

    submissions: Mapping[str, Submission]
    operations: Mapping[str, ae.Operation]
    tasks: Mapping[str, Task]
    eligibility: ae.Eligibility
    basis: ae.BasisCheck
    next_actor: str
    actions: Mapping[Step, Action | Consultation | Metered] = field(default_factory=dict)
    authorized: frozenset[Step] = frozenset()
    refresh: Callable[[Step], Facts] | None = None
    resolve: Callable[[Source], Material | None] | None = None
    handoff: Origin | None = None


@dataclass(frozen=True)
class Result:
    """公开执行结论及其可核对的来源。"""

    decision: ae.ExecutionDecision
    submission: Submission | None = None
    operation: ae.Operation | None = None
    next_actor: str | None = None
    tasks: tuple[Task, ...] = ()
    receipts: tuple[str, ...] = ()
    blocked: tuple[tuple[Step, ae.ExecutionDecision], ...] = ()
    reused: tuple[Source, ...] = ()
    advice: tuple[tuple[Step, Advice], ...] = ()
    uses: tuple[MaterialUse, ...] = ()
    conflicts: tuple[ae.CallRef, ...] = ()


class Actions:
    """仅通过图运行上下文提供固定动作入口，授权和接收方不进入图状态。"""

    def __init__(self, accepted: ae.ExecutionDecision, submission: Submission, host: Host):
        self.meter = Meter(accepted, host.operations[submission.operation_id])
        self._accepted = accepted
        self._submission = submission
        self._host = host
        self.uses: list[MaterialUse] = []
        self.receipts: list[str] = []
        self.advice: list[tuple[Step, Advice]] = []
        self.blocked: list[tuple[Step, ae.ExecutionDecision]] = []

    @property
    def reused(self) -> tuple[Source, ...]:
        """保留按读取顺序返回的来源。"""
        return tuple(use.source for use in self.uses)

    def read(self, step: Step) -> str | None:
        """从宿主按原提交固定的来源读取该步骤所需正文。"""
        if not step.source or step not in self._submission.steps or step not in self._host.authorized:
            self.blocked.append((step, replace(self._accepted, action="stop", reason="unauthorized_step")))
            return None
        decision = self._review(step, "read")
        if decision.action != "continue":
            self.blocked.append((step, decision))
            return None
        pin = step.source
        material = self._host.resolve(pin) if self._host.resolve else None
        if not material:
            reason = "source_missing"
        elif material.source.location != pin.location:
            reason = "coverage_mismatch"
        elif material.source != pin or pin.object_ref != step.object_ref:
            reason = "source_changed"
        elif not (reason := material.rejection(step.purpose)):
            content = material.load()
            self.uses.append(MaterialUse(pin, material.kind, step.purpose,
                                         material.adoption if step.purpose == "formal" else None))
            return content
        self.blocked.append((step, replace(self._accepted, action="stop", reason=reason)))
        return None

    def perform(self, step: Step, *, request: Request | None = None) -> str | Advice | None:
        """仅提交中已获授权的步骤可交给对应接收方。"""
        action = self._host.actions.get(step)
        if step.source or not action or step not in self._submission.steps or step not in self._host.authorized:
            reason = "unauthorized_step"
        elif ((isinstance(action, Consultation) and not isinstance(request, Request))
              or (not isinstance(action, Consultation) and request is not None)):
            reason = "invalid_consultation"
        else:
            reason = None
        if reason:
            self.blocked.append((step, replace(self._accepted, action="stop", reason=reason)))
            return None
        if isinstance(action, Metered):
            return self._perform_metered(step, action)
        kind = "read" if isinstance(action, Consultation) else action.kind
        decision = self._review(step, kind)
        if decision.action != "continue":
            self.blocked.append((step, decision))
            return None
        if isinstance(action, Consultation):
            try:
                answer = action.consult(replace(self._accepted, scope=decision.scope), request)
            except ValueError as exc:
                self.blocked.append((step, replace(decision, action="stop", reason=str(exc))))
                return None
            self.advice.append((step, answer))
            return answer
        receipt = action.receive(step)
        self.receipts.append(receipt)
        return receipt

    def _perform_metered(self, step: Step, action: Metered) -> str | None:
        facts = self._host.refresh(step) if self._host.refresh else None
        decision = self._review(step, "read", facts)
        if decision.action == "continue":
            receipts = []
            decision = self.meter.perform(action, facts, receipts)
            self.receipts.extend(receipts)
            if decision.reason == "reserved":
                return receipts[0] if receipts else None
        self.blocked.append((step, decision))
        return None

    def _review(self, step: Step, kind: str, facts: Facts | None = None) -> ae.ExecutionDecision:
        if self._host.refresh is None:
            return replace(self._accepted, action="verify", reason="facts_unavailable")
        current = facts or self._host.refresh(step)
        eligibility = current.eligibility
        if eligibility.scope != frozenset({step.object_ref}):
            return replace(self._accepted, action="stop", reason="unauthorized_scope")
        if kind == "start_task":
            check = ae.check_eligibility(self._accepted, "start_task", eligibility)
            if check.action != "continue":
                return check
            kind = "read"
        decision = ae.check_basis(self._accepted, kind, eligibility, current.basis).decision
        if decision.action == "continue" and current.paused:
            return replace(decision, action="wait", reason="paused")
        return decision


def _origin_error(flow, context, source, submission, lookup):
    # 实时调用链不可被交接资料覆盖。跨宿主时由原提交独立证明交接内容。
    active = current_origin()
    expected = submission.origin if submission else None
    if (source is not None and source != expected) or (active and expected and active != expected):
        return "origin_mismatch"
    if expected and not (source or active):
        return "origin_missing"
    parent = active or source
    if not parent:
        return None
    if not lookup and flow.name in parent.path:
        return "recursive_workflow"
    if (not parent.path or len(set(parent.path)) != len(parent.path)
            or not parent.permits(context)
            or not submission or parent.key != submission.key):
        return "origin_mismatch"
    return None


def execute(
    flow: Workflow, context: ae.ExecutionContext, policy: ae.ExecutionPolicy, host: Host,
    *, request_id: str, original: ae.ExecutionCheckpoint | None = None,
) -> Result:
    """宿主提供原检查点时仅查回，否则使用当前载体执行确定性核对。"""
    submission = host.submissions.get(request_id)
    reason = _origin_error(flow, context, host.handoff, submission, original is not None)
    if reason:
        return Result(ae.ExecutionDecision(context, policy, "reject", reason, frozenset()))
    accepted = ae.admit(context, policy)
    if accepted.action != "request":
        return Result(accepted)
    operation = host.operations.get(context.operation_id)
    if ((context.carrier == "request" and context.carrier_id != request_id)
            or not submission or not operation or not submission.matches(flow, context, operation)):
        return Result(replace(accepted, action="reject", reason="submission_mismatch"))
    current = ae.check_basis(accepted, "read", host.eligibility, host.basis).decision
    if current.action == "continue" and current.scope != context.scope:
        current = replace(current, action="stop", reason="unauthorized_scope")
    if current.action != "continue":
        return Result(current, next_actor=host.next_actor)
    if original is not None:
        return _lookup(flow, accepted, submission, operation, host, original)
    return _run(flow, accepted, submission, operation, host)


def _lookup(flow, accepted, submission, operation, host, original):
    if not submission.matches(flow, original.accepted.context, operation):
        return Result(replace(accepted, action="reject", reason="original_mismatch"))
    prior = ae.continue_work("lookup", original, operation, host.eligibility, host.basis)
    return Result(prior.decision, submission, operation)


def _run(flow: Workflow, accepted: ae.ExecutionDecision, submission: Submission,
         operation: ae.Operation, host: Host) -> Result:
    tasks = _verified_tasks(submission, host)
    if tasks is None:
        return Result(replace(accepted, action="reject", reason="task_mismatch"))
    actions = Actions(accepted, submission, host) if (
        host.actions or any(step.source for step in submission.steps)
    ) else None
    feedback = _evaluate(flow, accepted.context, actions or submission, key=submission.key, source=host.handoff)
    if actions:
        operation = actions.meter.operation
    rules = actions.meter.rules() if actions else ae.ExecutionRules(accepted, operation.ledger(accepted))
    decision = rules.decide(host.eligibility, host.basis, feedback).decision
    if actions:
        # 未获准的扩围不影响候选目标，原提交所需材料或已获准步骤受阻则不能宣告完成。
        for step, denied in actions.blocked:
            if step in host.authorized or (step.source and step in submission.steps):
                updated = operation if operation is not host.operations[submission.operation_id] else None
                return Result(denied, operation=updated, next_actor=host.next_actor,
                              receipts=tuple(actions.receipts), conflicts=tuple(actions.meter.conflicts),
                              advice=tuple(actions.advice) if denied.reason == "approval_denied" else (),
                              blocked=tuple(actions.blocked), reused=actions.reused, uses=tuple(actions.uses))
    done = decision.outcome and decision.outcome.goal_met
    return Result(decision, submission, operation, None if done else host.next_actor, tasks,
                  tuple(actions.receipts) if actions else (), tuple(actions.blocked) if actions else (),
                  actions.reused if actions else (), tuple(actions.advice) if actions else (),
                  tuple(actions.uses) if actions else ())


def _verified_tasks(submission: Submission, host: Host) -> tuple[Task, ...] | None:
    tasks = []
    for step in submission.steps:
        if step.task_id is None:
            continue
        task = host.tasks.get(step.task_id)
        if (not task or task.key != submission.key or task.basis != submission.basis
                or task.object_ref != step.object_ref or task.result_ref != step.result_ref):
            return None
        tasks.append(task)
    return tuple(tasks)


@dataclass(frozen=True)
class RestrictedEntry:
    """可信宿主为本次操作绑定唯一流程及提交，工具调用者仅提供动作。"""

    flow: Workflow
    context: ae.ExecutionContext
    policy: ae.ExecutionPolicy
    host: Host
    request_id: str
    visible: bool = False
    original: ae.ExecutionCheckpoint | None = None

    def call(self, payload: object) -> Result:
        """与直接调用共用提交、资格及动作检查。"""
        if self.visible is not True:
            return self._reject("not_exposed")
        if payload == {"action": "lookup"}:
            if self.original is None:
                return self._reject("original_missing")
        elif payload != {"action": "submit"}:
            return self._reject("unsupported_action")
        return execute(self.flow, self.context, self.policy, self.host,
                       request_id=self.request_id, original=self.original)

    def _reject(self, reason: str) -> Result:
        return Result(ae.ExecutionDecision(self.context, self.policy, "reject", reason, frozenset()))
