"""按宿主核实的提交、累计与任务事实关联确定性流程。"""

from collections.abc import Callable, Mapping
from contextvars import ContextVar
from dataclasses import astuple, dataclass, field, replace
from functools import wraps
from itertools import groupby
from json import dumps
from operator import itemgetter
from threading import Lock
from typing import Literal

from app import agent_execution as ae
from app.core.contracts.task import TaskStatus
from . import Origin, Workflow, _evaluate, current_origin
from .metering import Meter, Metered
from .consultation import Advice, Consultation, Request, Specialist
from .materials import Material, MaterialUse, Source, Step


@dataclass
class NodeFacts:
    """仅在开发回调范围内记录当前节点核对过的前提和实际收件数。"""

    dependencies: list[str] = field(default_factory=list)
    received: int = 0
    specialist: int = 0
    references: list[str] = field(default_factory=list)


node_facts: ContextVar[NodeFacts | None] = ContextVar("workflow_node_facts", default=None)


call_observer: ContextVar[Callable | None] = ContextVar("workflow_call_observer", default=None)


def _observed(kind):
    """只把已有入口的执行区间及返回决策交给当前开发回调。"""
    def decorate(function):
        @wraps(function)
        def invoke(*args, **kwargs):
            observer = call_observer.get()
            if observer is None:
                return function(*args, **kwargs)
            with observer(kind) as facts:
                result = function(*args, **kwargs)
                facts["action"] = result.decision.action
                facts["reason"] = result.decision.reason
                if kind == "decision":
                    facts["capacity"] = result.decision.capacity
                return result
        return invoke
    return decorate


@dataclass(frozen=True)
class Requirement:
    """业务声明消费者需要的前提，候选项附带优先级，较小者优先。

    同时指定 decision 和 options 时，答复按唯一 result_ref 选择来源。
    自动生成的选项按固定步骤及来源区分，答复须原样引用公开待办中的值。
    """

    name: str
    options: tuple[tuple[Step, int], ...] = ()
    skip: str = ""
    provider: str = ""
    waiting_for: str = ""
    fallback: str = ""
    decision: str = ""


@dataclass(frozen=True)
class Dependency:
    """前提对具体消费者的影响，选中只证明来源可用，不读取正文。"""

    consumer: Step
    name: str
    status: Literal["satisfied", "unneeded", "missing", "waiting", "stopped"]
    reason: str
    selected: Step | None = None
    choices: frozenset[Step] = frozenset()
    rejected: tuple[tuple[Step, str], ...] = ()
    decision_key: str = ""

    @property
    def blocks(self) -> bool:
        """动作准入和最终交付都须排除尚未满足的必要前提。"""
        return self.status in {"missing", "waiting", "stopped"}


@dataclass(frozen=True)
class Task:
    """宿主已核实的任务状态及成果，状态本身不证明达成。"""

    key: ae.OperationKey
    basis: str
    status: TaskStatus
    object_ref: str
    result_ref: str
    required: bool = True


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
class Supplement:
    """宿主在补充前核实方向、必要性与业务资源。"""

    direction: Literal["forward", "upstream"]
    necessary: bool
    available: bool


@dataclass(frozen=True)
class Action:
    """宿主绑定到固定步骤的确定性操作，不承担工具或模型调用。"""

    kind: Literal["read", "write", "start_task"]
    receive: Callable[[Step], str]
    supplement: Callable[[], Supplement] | None = None


@dataclass(frozen=True)
class Facts:
    """宿主按当前步骤查回的实际资格和依据。"""

    eligibility: ae.Eligibility
    basis: ae.BasisCheck
    paused: bool = False
    operation: ae.Operation | None = None
    # 当前载体仍需启动的完整计划。None 沿用原计划，空表释放全部计划预留。
    plan: dict[str, ae.NecessaryStep] | None = None
    # 宿主按实际业务动作核实工具用途，申请自身不能证明可独立交付。
    tool_value: str | None = None
    reviewed: frozenset[ae.CallRef] = frozenset()
    retry_actor: str = ""
    # 必须共同生效的剩余申请总量（含当前申请，不含另列的必要预留）。
    joint_required: dict[str, int] | None = None
    unavailable: Literal["capacity", "service"] | None = None


@dataclass(frozen=True)
class Gap:
    """业务按稳定问题标识绑定交回内容，专项不能自行指定责任方。"""

    reason: str
    evidence: str
    object_ref: str
    owner: str
    options: tuple[str, ...]
    release: str = ""
    prerequisite: str = ""
    stopped: bool = False


@dataclass(frozen=True)
class Answer:
    """宿主在当前提交下查回的事实，effective 由业务核实。"""

    kind: str
    key: str
    basis: str
    evidence: str
    choice: str
    effective: bool

    def matches(self, key: str, basis: str, gap: Gap) -> bool:
        """决定须针对当前问题、版本、依据及可行选项。"""
        return (self.kind == "decision" and self.effective
                and (self.key, self.basis, self.evidence) == (key, basis, gap.evidence)
                and self.choice in gap.options)


@dataclass(frozen=True)
class Todo:
    """按同一提交内的稳定问题标识合并实际受影响的步骤。"""

    key: str
    gap: Gap
    consumers: frozenset[Step]


@dataclass(frozen=True)
class Replay:
    """宿主以提交身份查回原输入、受理及按步骤核实的生效事实。"""

    submission: Submission
    original: ae.ExecutionCheckpoint
    adoptions: Mapping[Step, ae.AdoptionReceipt]
    absent: frozenset[Step] = frozenset()
    lost: frozenset[Step] = frozenset()

    def adoption(self, step: Step) -> ae.AdoptionReceipt | None:
        """只有原载体对该对象及该修订的回执可用于定位。"""
        receipt = self.adoptions.get(step)
        if (receipt and receipt.scope == step.object_ref
                and receipt.matches(self.original.accepted.context, step.result_ref)):
            return receipt
        return None


@dataclass(frozen=True)
class Host:
    """本次宿主提供的可信快照，各索引在当前租户与主体下查回。"""

    submissions: Mapping[str, Submission]
    operations: Mapping[str, ae.Operation]
    tasks: Mapping[str, Task]
    eligibility: ae.Eligibility
    basis: ae.BasisCheck
    next_actor: str
    actions: Mapping[Step, Action | Consultation | Specialist | Metered] = field(default_factory=dict)
    authorized: frozenset[Step] = frozenset()
    refresh: Callable[[Step], Facts] | None = None
    resolve: Callable[[Source], Material | None] | None = None
    handoff: Origin | None = None
    requirements: Mapping[Step, tuple[Requirement, ...]] = field(default_factory=dict)
    gaps: Mapping[str, Gap] = field(default_factory=dict)
    replays: Mapping[str, Replay] = field(default_factory=dict)
    # 原提交按固定依据核实的独立成果，供入口停止时列出仍有效部分。
    retained_feedback: ae.ExecutionFeedback | None = None
    answers: Mapping[str, Answer] = field(default_factory=dict)
    histories: Mapping[str, ae.Exploration] = field(default_factory=dict)
    # 宿主按本次提交查重、核准的独立意图。仅换载体或改写要求不能签发。
    authorized_intents: Mapping[str, str] = field(default_factory=dict)


@dataclass(frozen=True)
class Result:
    """公开执行结论及其可核对的来源。

    调用方按 deliverable 交付。它在业务核验后排除未满足的依赖、未决调用、
    待核回执及受阻范围。decision.outcome 仅描述共享规则对其输入的裁决，
    可能仍包含上述范围。拒绝、查回或等待核实时可能没有 outcome，
    此时仍可保留独立核实的成果，不能据此认定整体达成。
    """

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
    dependencies: tuple[Dependency, ...] = ()
    conflicts: tuple[ae.CallRef, ...] = ()
    gaps: tuple[Gap, ...] = ()
    adoptions: tuple[ae.AdoptionReceipt, ...] = ()
    todos: tuple[Todo, ...] = ()
    exploration: ae.Exploration | None = None
    pending_calls: tuple[ae.CallRecord, ...] = ()
    deliverable: frozenset[str] = frozenset()
    continuation: ae.Continuation | None = None

    @property
    def resource_action(self) -> str | None:
        """仅提示下一步，等待和申请追加均不授予执行许可。"""
        capacity = self.decision.capacity
        if self.decision.reason == "exhausted" and capacity:
            for (scope, resource), check in capacity.checks.items():
                layer = capacity.budget.layers.get(scope)
                if (layer and check.reason == "exhausted" and resource in layer.extendable
                        and check.limit + check.gap <= layer.hard.get(resource, check.limit + check.gap)):
                    return "request_extension"
        return {
            "capacity_unavailable": "wait_capacity",
            "service_unavailable": "wait_service",
            "protected": "complete_required_work",
            "verify": "reconcile_calls",
            "exhausted": "stop",
        }.get(self.decision.reason)


def _unsettled(ledger):
    return tuple(record for record in ledger.operation_calls()
                 if record.status == "reserved" or record.pending)


def _unreviewed(ledger, reviewed=frozenset()):
    return tuple(record for record in ledger.calls.values() if record.needs_review(reviewed))


def _delivery(accepted, feedback, calls, *, outcome=None):
    """优先使用共享裁决。仅独立重核时按当前反馈计算，不能沿用旧终态的成果。"""
    if outcome is None:
        # 仅作核对，不重开原工作，也不向动作接收方传递重核用的决定。
        check = replace(accepted, action="request", outcome=None) if accepted.action == "finish" else accepted
        outcome = ae.verify(check, feedback).outcome
    valid = outcome.deliverable - feedback.dependencies if outcome else frozenset()
    for record in calls:
        valid -= record.ref.scope or accepted.context.scope
    return valid


class Actions:
    """仅通过图运行上下文提供固定动作入口，授权和接收方不进入图状态。"""

    def __init__(self, accepted: ae.ExecutionDecision, submission: Submission, host: Host):
        self.meter = Meter(accepted, host.operations[submission.operation_id])
        self.meter.history = host.histories.get(submission.operation_id)
        self._accepted = accepted
        self._submission = submission
        self._host = host
        self.questions = dict(host.gaps)
        self.gaps: dict[str, Gap] = {}
        self.replay: Replay | None = None
        self._effects: dict[Step, str | None] = {}
        self._lock = Lock()
        self.remaining: set[Step] = set()
        self.dependencies: list[Dependency] = []
        self.uses: list[MaterialUse] = []
        self.receipts: list[str] = []
        self._assignments: dict[Step, ae.Assignment] = {}
        self.advice: list[tuple[Step, Advice]] = []
        self.blocked: list[tuple[Step, ae.ExecutionDecision]] = []

    @property
    def steps(self) -> tuple[Step, ...]:
        """首次执行与接续均提供本次范围内的只读步骤。"""
        return tuple(step for step in self._submission.steps if step.object_ref in self._host.eligibility.scope)

    @property
    def reused(self) -> tuple[Source, ...]:
        """保留按读取顺序返回的来源。"""
        return tuple(use.source for use in self.uses)

    def report(self, key: str) -> None:
        """同一问题在本次执行中只交回一次，等待所属业务推进。"""
        gap = self._host.gaps.get(key)
        if gap is None or gap.object_ref not in self._accepted.scope:
            raise ValueError("invalid_gap")
        self.gaps.setdefault(key, gap)

    def assess(self, consumer: Step) -> tuple[Dependency, ...]:
        """按需核对业务声明的前提，保留每次核对的出处。"""
        results = tuple(
            self._classify(consumer, req) if req.options or not req.decision else self._decision(consumer, req.decision)
            for req in self._host.requirements.get(consumer, ())
        )
        self.dependencies.extend(results)
        if results and (facts := node_facts.get()):
            facts.dependencies.extend(dep.status for dep in results[:32 - len(facts.dependencies)])
        return results

    def _classify(self, consumer: Step, req: Requirement) -> Dependency:
        if req.skip:
            return Dependency(consumer, req.name, "unneeded", req.skip)
        rejected = []
        priority = itemgetter(1)
        for _, group in groupby(sorted(req.options, key=priority), key=priority):
            candidates = tuple(dict.fromkeys(step for step, _ in group))
            choices = set()
            for step in candidates:
                material, decision = self._material(step)
                if material:
                    choices.add(step)
                else:
                    rejected.append((step, decision.reason))
            # 整组失效时仍须核实已有选择，不能绕过答复直接降级。
            if len(candidates) > 1 or req.decision:
                selected = self._choose(consumer, req, candidates, choices, tuple(rejected))
                if selected:
                    return selected
            if choices:
                return Dependency(consumer, req.name, "satisfied", "source_verified", choices.pop(),
                                  rejected=tuple(rejected))
        if req.fallback:
            return Dependency(consumer, req.name, "unneeded", req.fallback, rejected=tuple(rejected))
        if req.waiting_for:
            return Dependency(consumer, req.name, "waiting", req.waiting_for, rejected=tuple(rejected))
        return Dependency(consumer, req.name, "missing", req.provider or "source_missing",
                          rejected=tuple(rejected))

    def _choose(self, consumer, req, candidates, choices, rejected):
        """声明的问题用成果引用匹配答复。自动问题以固定来源区分同名成果。"""
        key = req.decision
        if key:
            answer = self._host.answers.get(key)
            if not choices and (not answer or all(step.result_ref != answer.choice for step in candidates)):
                return None
            options = {step.result_ref: step for step in choices}
        else:
            options = {dumps(astuple(step), ensure_ascii=False): step for step in candidates}
            key = dumps([consumer.object_ref, req.name, sorted(options)], ensure_ascii=False)
            labels = tuple(sorted(options))
            question = Gap(req.name, key, consumer.object_ref, "creator", labels, release="确认来源")
            answer = self._host.answers.get(key)
            if answer and answer.matches(key, self._submission.basis, question):
                if options[answer.choice] not in choices:
                    return Dependency(consumer, req.name, "missing", "source_missing", rejected=rejected)
            elif len(choices) < 2:
                return None
            options = {label: step for label, step in options.items() if step in choices}
            self.questions[key] = replace(question, options=tuple(sorted(options)))
        decision = self._decision(consumer, key)
        if decision.status == "satisfied":
            selected = options.get(self._host.answers[key].choice)
            if selected and len(options) == len(choices):
                return Dependency(consumer, req.name, "satisfied", "source_verified", selected,
                                  rejected=rejected)
            return Dependency(consumer, req.name, "missing", "source_missing", rejected=rejected)
        return replace(decision, name=req.name, choices=frozenset(choices), rejected=rejected,
                       reason="creator_choice" if decision.status == "waiting" else decision.reason)

    def _decision(self, consumer: Step, key: str) -> Dependency:
        """只沿未解决的前置问题检查可达性，不启动上游或轮询。"""
        seen = set()
        current = key
        while current:
            if current in seen:
                return Dependency(consumer, key, "stopped", "wait_cycle")
            seen.add(current)
            gap = self.questions.get(current)
            if not gap or gap.object_ref not in self._accepted.scope:
                return Dependency(consumer, key, "stopped", "unreachable")
            if gap.stopped:
                return Dependency(consumer, key, "stopped", "followup_stopped")
            answer = self._host.answers.get(current)
            if answer and answer.matches(current, self._submission.basis, gap):
                if current == key:
                    return Dependency(consumer, key, "satisfied", "decision_effective")
                break
            if not (gap.release and gap.owner and gap.options):
                return Dependency(consumer, key, "stopped", "unreachable")
            current = gap.prerequisite
        return Dependency(consumer, key, "waiting", "decision_required", decision_key=key)

    def _material(self, step: Step) -> tuple[Material | None, ae.ExecutionDecision]:
        pin = step.source
        if not pin or step not in self._submission.steps or step not in self._host.authorized:
            return None, self._refuse(step, "unauthorized_step")
        decision = self._review(step, "read")
        if decision.action != "continue":
            return None, decision
        material = self._host.resolve(pin) if self._host.resolve else None
        if not material:
            reason = "source_missing"
        elif material.source.location != pin.location:
            reason = "coverage_mismatch"
        elif material.source != pin or pin.object_ref != step.object_ref:
            reason = "source_changed"
        elif not (reason := material.rejection(step.purpose)):
            return material, decision
        return None, self._refuse(step, reason)

    def _refuse(self, step, reason):
        return replace(self._accepted, action="stop", reason=reason, scope=frozenset({step.object_ref}))

    def read(self, step: Step) -> str | None:
        """从宿主按原提交固定的来源读取该步骤所需正文。"""
        material, decision = self._material(step)
        if not material:
            self.blocked.append((step, decision))
            return None
        if self._pending(step):
            return None
        content = material.load()
        self.uses.append(MaterialUse(material.source, material.kind, step.purpose,
                                     material.adoption if step.purpose == "formal" else None))
        return content

    def recover(self, replay: Replay) -> None:
        """即使图从结束处返回，也必须独立核实原提交中的业务动作。"""
        self.replay = replay
        for step in self.steps:
            action = self._host.actions.get(step)
            if step.task_id or replay.adoption(step) or step.source:
                continue
            if step in replay.lost:
                status, reason = "stop", "position_lost"
            elif step in replay.adoptions or step not in replay.absent:
                status, reason = "reconcile", "verify_effect"
            elif step.object_ref in self._accepted.scope and step in self._host.authorized and action:
                self.remaining.add(step)
                continue
            else:
                status, reason = "stop", "unauthorized_step"
            self.blocked.append((step, replace(self._accepted, action=status, reason=reason,
                                               scope=frozenset({step.object_ref}))))

    def perform(self, step: Step, *, request: Request | None = None) -> str | Advice | None:
        """仅提交中已获授权的步骤可交给对应接收方。"""
        if self.replay and step.object_ref not in self._host.eligibility.scope:
            # 全图可能重入。范围外的步骤仍由原回执核对，不把它误报为本次失败。
            return None
        action = self._host.actions.get(step)
        if step.source or not action or step not in self._submission.steps or step not in self._host.authorized:
            reason = "unauthorized_step"
        elif ((isinstance(action, Consultation) and not isinstance(request, Request))
              or (not isinstance(action, Consultation) and request is not None)):
            reason = "invalid_consultation"
        else:
            reason = None
        if reason:
            self.blocked.append((step, self._refuse(step, reason)))
            return None
        if any(gap.object_ref == step.object_ref for gap in self.gaps.values()) or self._pending(step):
            return None
        if step.task_id and (self.replay or not isinstance(action, Action) or action.kind != "read"):
            if (facts := node_facts.get()) and len(facts.references) < 32:
                facts.references.append("task")
            return step.task_id
        if self.replay:
            if receipt := self.replay.adoption(step):
                if (facts := node_facts.get()) and len(facts.references) < 32:
                    facts.references.append("adoption")
                return receipt.receipt_id
        return self._submit(step, action, request)

    def _submit(self, step, action, request):
        effect = isinstance(action, Action) and action.kind in {"write", "start_task"}
        with self._lock:
            if step in self._effects:
                return self._effects[step]
            if self.replay:
                if step not in self.remaining:
                    return None
                self.remaining.remove(step)
            if effect:
                # 并行重入时尚无回执，不能再次提交，也不等待另一节点。
                self._effects[step] = None
        answer = self._deliver(step, action, request)
        if effect:
            with self._lock:
                self._effects[step] = answer
        return answer

    def _deliver(self, step, action, request):
        if isinstance(action, Metered):
            return self._perform_metered(step, action)
        kind = "read" if isinstance(action, Consultation) else action.kind
        decision = self._review(step, kind)
        if isinstance(action, Action) and action.supplement and decision.action == "continue":
            check = action.supplement()
            if check.direction != "forward" or not check.necessary or not check.available:
                decision = replace(decision, action="stop", reason="invalid_supplement")
        if decision.action != "continue":
            self.blocked.append((step, decision))
            return None
        if isinstance(action, (Consultation, Specialist)):
            try:
                accepted = replace(self._accepted, scope=decision.scope)
                if isinstance(action, Specialist):
                    answer, self._assignments[step] = action.deliver(accepted, self._assignments)
                    if facts := node_facts.get():
                        facts.specialist += 1
                else:
                    answer = action.consult(accepted, request)
            except ValueError as exc:
                self.blocked.append((step, replace(decision, action="stop", reason=str(exc))))
                return None
            self.advice.append((step, answer))
        else:
            answer = action.receive(step)
            if facts := node_facts.get():
                facts.received += 1
            self.receipts.append(answer)
        return answer

    def _pending(self, step: Step) -> bool:
        return any(d.blocks for d in self.assess(step))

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
        if step.object_ref not in self._accepted.scope:
            return self._refuse(step, "unauthorized_scope")
        if self._host.refresh is None:
            return replace(self._refuse(step, "facts_unavailable"), action="verify")
        current = facts or self._host.refresh(step)
        if conflict := self.meter.refresh(current):
            return replace(conflict, scope=frozenset({step.object_ref}))
        eligibility = current.eligibility
        if eligibility.scope != frozenset({step.object_ref}):
            return self._refuse(step, "unauthorized_scope")
        decision = self._check_current(kind, current)
        if decision.action == "continue" and facts is None and current.plan is not None:
            if rejected := self.meter.refresh_plan(current.plan):
                return replace(rejected, scope=decision.scope)
        return decision

    def _check_current(self, kind, current):
        eligibility = current.eligibility
        accepted = self._accepted
        if self.meter.history:
            accepted = replace(accepted, progress=self.meter.history.progress)
        if kind == "start_task":
            check = ae.check_eligibility(accepted, "start_task", eligibility)
            if check.action != "continue":
                return check
        decision = ae.check_basis(accepted, "read" if kind == "start_task" else kind,
                                  eligibility, current.basis).decision
        if decision.action == "continue" and current.paused:
            decision = replace(decision, action="wait", reason="paused")
        if decision.action == "continue":
            ledger = self.meter.rules().ledger
            for record in _unsettled(ledger):
                if not record.ref.scope or eligibility.scope & record.ref.scope:
                    return replace(decision, action="verify", reason=record.status)
            # 允许读取待核材料，但核实前不能再写入或受理同范围工作。
            if kind in ("write", "start_task"):
                for record in _unreviewed(ledger, self.meter.reviewed):
                    if not record.ref.scope or eligibility.scope & record.ref.scope:
                        return replace(decision, action="verify", reason="received")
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
    if reason := parent.rejection(flow, context, lookup=lookup):
        return reason
    if not submission or parent.key != submission.key:
        return "origin_mismatch"
    return None


def execute(
    flow: Workflow, context: ae.ExecutionContext, policy: ae.ExecutionPolicy, host: Host,
    *, request_id: str, original: ae.ExecutionCheckpoint | None = None, resume: bool = False,
    revise_from: str | None = None, retry_from: str | None = None,
    reanalyze_from: str | None = None,
) -> Result:
    """原提交默认只查回。resume 原地恢复，改稿、关联重试或独立重做须指定原提交。"""
    accepted = ae.admit(context, policy)
    if accepted.action != "request":
        return Result(accepted)
    submission = host.submissions.get(request_id)
    replay = host.replays.get(request_id)
    if replay and original is None:
        original = replay.original
    reason = _origin_error(flow, context, host.handoff, submission, original is not None and not resume)
    if reason:
        return Result(replace(accepted, action="reject", reason=reason, scope=frozenset()))
    operation = host.operations.get(context.operation_id)
    wrong_request = context.carrier == "request" and context.carrier_id != request_id
    if (wrong_request or not submission
            or (reanalyze_from is None and (not operation or not submission.matches(flow, context, operation)))):
        return Result(replace(accepted, action="reject", reason="submission_mismatch"))
    links = [(kind, ref) for kind, ref in (
        ("revise", revise_from), ("retry", retry_from), ("reanalyze", reanalyze_from)
    ) if ref is not None]
    if links:
        if original or resume or len(links) != 1:
            return Result(replace(accepted, action="reject", reason="invalid_intent"))
        kind, source = links[0]
        intent = host.authorized_intents.get(request_id) if kind == "reanalyze" else None
        return _continue_as_new(flow, accepted, submission, host, kind, source, intent)
    return _open(_Execution(flow, accepted, submission, operation, host), replay, original, resume)


@dataclass(frozen=True)
class _Execution:
    """已匹配原提交与目标的执行信息，查回和恢复意图另传。"""

    flow: Workflow
    accepted: ae.ExecutionDecision
    submission: Submission
    operation: ae.Operation
    host: Host


def _open(run, replay, original, resume):
    accepted, operation, host = run.accepted, run.operation, run.host
    if history := host.histories.get(accepted.context.operation_id):
        accepted = replace(accepted, progress=history.progress)
        run = replace(run, accepted=accepted)
    current = (ae.check_eligibility(accepted, "read", host.eligibility) if resume and replay else
               ae.check_basis(accepted, "read", host.eligibility, host.basis).decision)
    if current.action == "continue" and current.scope != accepted.context.scope and not (resume and replay):
        current = replace(current, action="stop", reason="unauthorized_scope")
    if current.action != "continue":
        if current.reason in {"basis_changed", "target_deleted", "human_edit"}:
            ledger = operation.ledger(accepted)
            calls = _unsettled(ledger)
            kept = (_delivery(accepted, host.retained_feedback, calls + _unreviewed(ledger))
                    if host.retained_feedback else frozenset())
            return Result(current, run.submission, operation, host.next_actor, pending_calls=calls,
                          deliverable=kept - current.scope)
        return Result(current, next_actor=host.next_actor)
    return _route(run, replay, original, resume)


def _confirmed_basis(host, prior):
    if host.basis.receipt and host.basis.receipt not in prior.adoptions:
        return replace(host, basis=replace(host.basis, receipt=None))
    return host


def _continue_as_new(flow, accepted, submission, host, kind, request_id, intent):
    """按原提交核实历史，改稿时保留完整变化供共享规则重核依赖。"""
    eligible = ae.check_eligibility(accepted, "start_task", host.eligibility)
    if eligible.action != "continue":
        return Result(eligible, next_actor=host.next_actor)
    replay = host.replays.get(request_id)
    operation = host.operations.get(replay.submission.operation_id) if replay else None
    if not operation or replay.submission != host.submissions.get(request_id):
        return Result(replace(accepted, action="reject", reason="original_mismatch"))
    if kind == "reanalyze" and accepted.context.operation_id in host.operations:
        return Result(replace(accepted, action="reject", reason="invalid_target"))
    prior = _lookup(_Execution(flow, accepted, replay.submission, operation, host), replay.original, replay)
    if prior.decision.action != "lookup":
        return prior
    host = _confirmed_basis(host, prior)
    link = ae.continue_work(kind, replay.original, operation, host.eligibility,
                            host.basis, target=accepted.context, authorized_intent=intent)
    if kind == "reanalyze" and link.adopted:
        # 原回执解释的是旧稿到新稿的变化，不是新操作的采用或新增变更。
        basis = replace(host.basis, receipt=None, changed=host.basis.changed - {link.adopted.scope})
        host = replace(host, basis=basis)
    return _run_linked(flow, submission, host, prior, link)


def _run_linked(flow, submission, host, prior, link):
    if link.accepted is None:
        return _stopped(prior, link, host)
    accepted = link.accepted
    if not submission.matches(flow, accepted.context, link.operation):
        return Result(replace(accepted, action="reject", reason="submission_mismatch"))
    if any(step.object_ref not in link.decision.scope for step in submission.steps):
        return Result(replace(link.decision, action="stop", reason="unauthorized_scope"))
    host = replace(host, operations={**host.operations, submission.operation_id: link.operation})
    result = _run(_Execution(flow, accepted, submission, link.operation, host), continuation=link)
    return replace(result, continuation=link, adoptions=prior.adoptions,
                   operation=result.operation or link.operation)


def _stopped(prior, link, host):
    accepted = link.original.accepted
    ledger = link.operation.ledger(accepted)
    calls = _unsettled(ledger)
    kept = frozenset()
    if host.retained_feedback and (link.decision.reason in {"basis_changed", "human_edit", "target_deleted"}
                                   or link.decision.action in {"hold", "verify_response", "reconcile"}):
        kept = _delivery(replace(accepted, progress=link.exploration.progress),
                         host.retained_feedback, calls + _unreviewed(ledger))
        kept = (kept & link.completed & host.eligibility.scope) - link.decision.scope
    return replace(prior, decision=link.decision, operation=link.operation,
                   continuation=link, pending_calls=calls, exploration=link.exploration, deliverable=kept)


def _route(run, replay, original, resume):
    accepted, submission = run.accepted, run.submission
    if replay and (submission != replay.submission or original != replay.original):
        return Result(replace(accepted, action="reject", reason="original_mismatch"))
    if resume and replay:
        return _resume(run, replay)
    if resume:
        return Result(replace(accepted, action="reject", reason="original_missing"))
    if original is not None:
        return _lookup(run, original, replay)
    return _run(run)


@_observed("resume")
def _resume(run, replay):
    accepted, submission, operation, host = run.accepted, run.submission, run.operation, run.host
    original = replay.original
    context = accepted.context
    prior = _lookup(run, original, replay)
    if prior.decision.action != "lookup":
        return prior
    if original.accepted.context != context:
        return Result(replace(accepted, action="reject", reason="original_mismatch"))
    host = _confirmed_basis(host, prior)
    link = ae.continue_work("resume", original, operation, host.eligibility, host.basis)
    if link.decision.action != "continue":
        return _stopped(prior, link, host)
    host = replace(host, operations={**host.operations, submission.operation_id: link.operation})
    work = replace(original.accepted, scope=link.decision.scope, progress=link.decision.progress)
    result = _run(replace(run, accepted=work, operation=link.operation, host=host), replay, link)
    return replace(result, adoptions=prior.adoptions, tasks=prior.tasks, continuation=link,
                   operation=result.operation or link.operation, submission=submission)


@_observed("lookup")
def _lookup(run, original, replay):
    flow, accepted, submission, operation, host = run.flow, run.accepted, run.submission, run.operation, run.host
    if not submission.matches(flow, original.accepted.context, operation):
        return Result(replace(accepted, action="reject", reason="original_mismatch"))
    prior = ae.continue_work("lookup", original, operation, host.eligibility, host.basis)
    tasks = _verified_tasks(submission, host)
    if tasks is None:
        return Result(replace(accepted, action="reject", reason="task_mismatch"))
    adoptions = tuple(receipt for step in submission.steps
                      if replay and (receipt := replay.adoption(step)))
    return Result(prior.decision, submission, operation, tasks=tasks, adoptions=adoptions)


def _run(run: _Execution, replay: Replay | None = None,
         continuation: ae.Continuation | None = None) -> Result:
    flow, accepted, submission, host = run.flow, run.accepted, run.submission, run.host
    tasks = _verified_tasks(submission, host)
    if tasks is None:
        return Result(replace(accepted, action="reject", reason="task_mismatch"))
    actions = Actions(accepted, submission, host)
    if continuation:
        actions.meter.history = continuation.exploration
    if replay:
        actions.recover(replay)
    context = accepted.context
    if replay and host.eligibility.scope != context.scope:
        context = replace(context, scope=host.eligibility.scope, authorized_scope=host.eligibility.scope)
    feedback = _evaluate(flow, context, actions, key=submission.key, source=host.handoff)
    return _conclude(run, replay, tasks, actions, feedback)


@_observed("decision")
def _conclude(run, replay, tasks, actions, feedback):
    """按实际反馈、回执和受阻步骤确定本次执行的交付范围。"""
    accepted, submission, host = run.accepted, run.submission, run.host
    dependencies = tuple(actions.dependencies)
    waiting: dict[str, set[Step]] = {}
    for dep in dependencies:
        if dep.decision_key:
            waiting.setdefault(dep.decision_key, set()).add(dep.consumer)
    todos = tuple(Todo(key, actions.questions[key], frozenset(steps)) for key, steps in waiting.items())
    pending = frozenset(d.consumer.object_ref for d in dependencies if d.blocks)
    gaps = tuple(actions.gaps.values())
    pending |= frozenset(gap.object_ref for gap in gaps)
    if replay:
        pending |= frozenset(step.object_ref for step in actions.remaining)
        pending |= accepted.context.scope - host.eligibility.scope
    pending |= frozenset(task.object_ref for task in tasks if task.required and task.status != TaskStatus.succeeded)
    if pending:
        feedback = replace(feedback, dependencies=feedback.dependencies | pending)
    operation = actions.meter.operation
    rules = actions.meter.rules()
    reviewed = frozenset(actions.meter.reviewed)
    final = rules.decide(host.eligibility, host.basis, feedback, reviewed=reviewed)
    decision = final.decision
    calls = _unsettled(rules.ledger)
    # 裁决只定位首笔风险，交付须逐项排除全部在途和本载体待核范围。
    risks = calls + _unreviewed(rules.ledger, reviewed)
    accepted = replace(accepted, progress=final.exploration.progress)
    delivery = (_delivery(accepted, feedback, risks, outcome=decision.outcome)
                if calls or decision.outcome or decision.reason == "received" else frozenset())
    if actions.blocked:
        # 未获准的扩围不影响候选目标，原提交所需材料或已获准步骤受阻则不能宣告完成。
        for step, denied in actions.blocked:
            if replay or step in host.authorized or (step.source and step in submission.steps):
                updated = operation if calls or operation is not host.operations[submission.operation_id] else None
                # 当前核验范围内的独立保留成果已获确认，范围外旧成果另查宿主。
                kept = delivery - (feedback.retained - host.eligibility.scope)
                if host.retained_feedback:
                    kept |= _delivery(accepted, host.retained_feedback, risks) - feedback.dependencies
                for _, blocked in actions.blocked:
                    kept -= blocked.scope
                return Result(denied, operation=updated,
                              next_actor=None if denied.reason == "goal_met" else host.next_actor,
                              receipts=tuple(actions.receipts), conflicts=tuple(actions.meter.conflicts),
                              advice=tuple(actions.advice) if denied.reason == "approval_denied" else (),
                              blocked=tuple(actions.blocked), reused=actions.reused, uses=tuple(actions.uses),
                              dependencies=dependencies, gaps=gaps, todos=todos, pending_calls=calls,
                              exploration=actions.meter.history,
                              deliverable=kept)
    done = decision.outcome and decision.outcome.goal_met
    owners = {gap.owner for gap in gaps} | {todo.gap.owner for todo in todos}
    actor = owners.pop() if len(owners) == 1 else host.next_actor
    return Result(decision, submission, operation, None if done else actor, tasks,
                  tuple(actions.receipts), tuple(actions.blocked), actions.reused, tuple(actions.advice),
                  tuple(actions.uses), dependencies, gaps=gaps, todos=todos,
                  exploration=final.exploration, pending_calls=calls, deliverable=delivery)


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

    @_observed("restricted")
    def call(self, payload: object) -> Result:
        """与直接调用共用提交、资格及动作检查。"""
        if self.visible is not True:
            return self._reject("not_exposed")
        if payload == {"action": "lookup"}:
            if self.original is None and self.host.replays.get(self.request_id) is None:
                return self._reject("original_missing")
        elif payload != {"action": "submit"}:
            return self._reject("unsupported_action")
        return execute(self.flow, self.context, self.policy, self.host,
                       request_id=self.request_id, original=self.original)

    def _reject(self, reason: str) -> Result:
        return Result(ae.ExecutionDecision(self.context, self.policy, "reject", reason, frozenset()))
