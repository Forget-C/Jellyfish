"""只决定工作归属与待核步骤，不签发外发或写入许可。"""

from dataclasses import dataclass, replace
from typing import Literal

from .admission import ExecutionContext, ExecutionDecision, admit
from .basis import AdoptionReceipt, BasisCheck
from .calls import record_call
from .checkpoint import ExecutionCheckpoint, resume
from .eligibility import Eligibility, check_eligibility
from .exploration import Exploration
from .operations import Operation, operation_key


@dataclass(frozen=True)
class Continuation:
    """original 保留原回执，operation 是决定所归属的操作。"""

    original: ExecutionCheckpoint
    operation: Operation
    decision: ExecutionDecision
    exploration: Exploration
    completed: frozenset[str]
    adopted: AdoptionReceipt | None = None
    accepted: ExecutionDecision | None = None


def continue_work(
    intent: Literal["refresh", "double_click", "resubmit", "lookup", "resume",
                    "retry", "revise", "reanalyze"],
    point: ExecutionCheckpoint, operation: Operation,
    eligibility: Eligibility, basis: BasisCheck, *, target: ExecutionContext | None = None,
    authorized_intent: str | None = None,
) -> Continuation:
    """point.accepted 可为原受理或已冻结的结束决定。

    authorized_intent 是宿主核实、获准且查重后的独立意图标识，禁止使用请求编号。
    新操作沿用基础限额，不复制旧消耗和追加。
    """
    old = point.accepted
    latest = operation.ledger(old)
    history = point.exploration or Exploration(old.progress)
    if old.outcome:
        history = replace(history, progress=old.progress)
    completed = old.outcome.completed if old.outcome else point.completed
    result = Continuation(point, operation, old, history, completed)
    if intent in ("refresh", "double_click", "resubmit", "lookup"):
        return replace(result, decision=replace(old, action="lookup", reason="original_submission"))
    operation = _reconcile(point, operation, latest)
    if operation is None:
        return replace(result, decision=replace(old, action="verify", reason="ledger_conflict"))
    latest = operation.ledger(old)
    result = replace(result, operation=operation)
    # 原检查点可能早于其他载体的未决调用或原调用的最新回执。
    uncertain = {k: r for ledger in operation.carriers.values() for k, r in ledger.calls.items()
                 if r.pending}
    calls = latest.calls | uncertain
    responses = point.pending_responses
    if responses is not None:
        saved = {r.ref for r in point.ledger.calls.values() if r.status == "saved"}
        responses = responses.union(r.ref for r in latest.calls.values()
                                    if r.status == "saved" and r.ref not in saved)
    point = replace(point, ledger=replace(latest, calls=calls), exploration=history,
                    pending_responses=responses)
    if intent == "resume":
        if old.action == "finish":
            return replace(result, decision=replace(old, action="stop", reason="terminal"))
        return _recover(result, point, eligibility, basis)
    return _continue_as_new(result, point, eligibility, basis, intent, target, authorized_intent)


def _reconcile(point, operation, latest):
    """仅重用能按原调用核实的回执。分叉计划、占用或矛盾回执须先核实。"""
    source = point.ledger.source
    if source == latest.source:
        return operation.apply(point.accepted, point.ledger)
    original = source[0].ledger(point.accepted) if source else None
    plan = point.ledger.budget.plan
    if plan != latest.budget.plan and (not original or plan != original.budget.plan):
        return None
    for key, record in point.ledger.calls.items():
        current = latest.calls.get(key)
        prior = original.calls.get(key) if original else None
        if not current or record.ref != current.ref:
            return None
        if record in (current, prior):
            continue
        # 检查点可能在写回之前保存。若按原调用能推进到操作的最新结果，沿用已结算事实。
        advanced = record_call(point.ledger, record.ref, current.status, usage=current.usage)
        if advanced.ledger.calls[key] == current:
            continue
        if current == prior or not current.pending:
            return None
        result = operation.record(point.accepted, record.ref, record.status, usage=record.usage)
        if result.operation.ledger(point.accepted).calls[key] != record:
            return None
        operation = result.operation
    return operation


def _continue_as_new(result, point, eligibility, basis, intent, target, authorized_intent):
    old = result.original.accepted
    if intent not in ("retry", "revise", "reanalyze") or not target:
        return replace(result, decision=replace(old, action="reject", reason="invalid_intent"))
    work = _new_work(result, target, intent, authorized_intent)
    checked = check_eligibility(work, "start_task", eligibility)
    if checked.action != "continue":
        return replace(result, decision=checked)
    return _link(result, replace(point, accepted=work, completed=result.completed), eligibility, basis,
                 authorized_intent if intent == "reanalyze" else None)


def _new_work(result, target, intent, authorized_intent):
    old = result.original.accepted
    operation = result.operation
    # 新载体使用原有硬限制和单次能力。累计与批准按原归属保留，原计划仍在原载体保护。
    source = operation.ledger(old).budget
    layers = {name: replace(layer, settled={}, reserved={}, increments={})
              for name, layer in source.layers.items()}
    if intent != "reanalyze":
        layers["operation"] = operation.total
    work = admit(target, old.policy, budget=replace(source, layers=layers, plan={}, other_planned={}))
    if work.action != "request":
        return work
    independent = intent == "reanalyze"
    if independent:
        valid = (isinstance(authorized_intent, str) and bool(authorized_intent.strip())
                 and authorized_intent != operation.key.intent
                 and target.operation_id != operation.operation_id)
    else:
        valid = (target.operation_id == operation.operation_id
                 and (target.basis == old.context.basis) == (intent == "retry"))
    carrier = target.carrier, target.carrier_id
    if (carrier == (old.context.carrier, old.context.carrier_id)
            or carrier in operation.carriers
            or not valid
            or operation_key(target, operation.key.intent) != operation.key):
        return replace(old, action="reject", reason="invalid_target")
    return work


def _link(result, point, eligibility, basis, authorized_intent):
    work = point.accepted
    target = work.context
    operation = result.operation
    receipt = basis.receipt
    if (receipt and receipt.matches(result.original.accepted.context, basis.revision)
            and receipt.scope in eligibility.scope & basis.changed
            and receipt.scope not in basis.deleted | basis.human_edits):
        own = frozenset({receipt.scope})
        result = replace(result, adopted=receipt)
        point = replace(point, pending_effects=point.pending_effects - own,
                        completed=point.completed | own)
        basis = replace(basis, changed=basis.changed - own)
    basis = replace(basis, receipt=None)
    if authorized_intent:
        if eligibility.scope != target.scope:
            return replace(result, decision=replace(work, action="reject", reason="unauthorized_scope"))
        risk = resume(replace(point, accepted=work, exploration=None, completed=frozenset()),
                      eligibility, basis).decision
        if risk.action != "continue":
            return replace(result, decision=risk)
        total = replace(operation.total, increments={}, settled={}, reserved={})
        fresh = Operation(operation_key(target, authorized_intent), target.operation_id, total)
        return Continuation(result.original, fresh, risk, Exploration(), frozenset(),
                            result.adopted, work)
    return _recover(result, point, eligibility, basis)


def _recover(result, point, eligibility, basis):
    review = resume(point, eligibility, basis)
    decision = review.decision
    history = replace(result.exploration, progress=decision.progress)
    completed = result.completed
    if decision.reason in ("basis_changed", "target_deleted", "human_edit"):
        completed -= decision.scope
    if (decision.context.basis != result.original.accepted.context.basis
            and decision.reason not in ("version_changed", "version_unavailable",
                                        "references_invalid", "unknown_source", "terminal")):
        history = _rebase(history, decision.context.basis)
        decision = replace(decision, progress=history.progress)
    accepted = (replace(point.accepted, progress=history.progress)
                if decision.action == "continue" else None)
    return replace(result, decision=decision, exploration=history, completed=completed,
                   accepted=accepted,
                   adopted=review.adopted or result.adopted)


def _rebase(history, basis):
    """按新版本定位同一问题，防止换版本绕过仍适用的局部停滞。"""
    def key(problem):
        return problem if isinstance(problem, str) else replace(problem, basis=basis)

    def remap(values):
        return {key(problem): value for problem, value in values.items()}

    def findings(values):
        return frozenset(replace(item, problem=key(item.problem)) for item in values)

    progress = history.progress
    updated = replace(progress, facts=findings(progress.facts), answers=findings(progress.answers),
                      unresolved=frozenset(map(key, progress.unresolved)))
    return replace(history, progress=updated, reasons=remap(history.reasons),
                   misses=remap(history.misses), history=remap(history.history),
                   limits=remap(history.limits), stopped=remap(history.stopped),
                   pending=findings(history.pending & progress.facts))
