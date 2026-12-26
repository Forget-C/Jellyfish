"""按独立问题判断是否等待创作者。"""

from dataclasses import dataclass, replace

from .admission import ExecutionDecision
from .basis import BasisCheck, check_basis
from .eligibility import Eligibility
from .evidence import Finding, HumanAnswer, Problem


@dataclass(frozen=True)
class HumanQuestion:
    """condition 是业务确认可由人工解除的阻塞条件，无此途径时留空。"""

    problem: Problem
    condition: str
    resumable: bool
    optional: bool = False


@dataclass(frozen=True)
class HumanReview:
    """只裁决当前问题。"""

    decision: ExecutionDecision
    condition: str | None = None
    answer: HumanAnswer | None = None
    applied: bool = False


def check_human(
    accepted: ExecutionDecision, eligibility: Eligibility, basis: BasisCheck,
    question: HumanQuestion, answer: HumanAnswer | None = None,
) -> HumanReview:
    """仅检查问题所在范围，不从答复推导任何额外授权。"""
    problem = question.problem
    scope = eligibility.scope & {problem.object_ref}
    work = check_basis(accepted, "read", replace(eligibility, scope=scope), basis).decision
    if work.action != "continue":
        return HumanReview(work)
    if (problem.goal != work.context.goal or problem.basis != work.context.basis
            or not problem.location.strip() or not problem.nature.strip()):
        return HumanReview(replace(work, action="verify", reason="invalid_question"))
    return _current_question(work, question, answer)


def _current_question(
    work: ExecutionDecision, question: HumanQuestion, answer: HumanAnswer | None,
) -> HumanReview:
    problem = question.problem
    answers = [a for a in work.progress.answers if a.problem == problem]
    decisions = {f.meaning for f in work.progress.facts
                 if f.problem == problem and f.kind == "effective_decision" and f.reliable}
    if len(answers) > 1 or len(decisions) > 1:
        return HumanReview(replace(work, action="verify", reason="answer_conflict"))
    previous = answers[0] if answers else None
    if decisions:
        # 暂缓或暂不知情没有作出判断，业务端稍后生效的决定可直接复用。
        if previous and previous.kind in ("defer", "unknown"):
            previous = None
        if any(a and (a.problem != problem or _meaning(a) not in decisions)
               for a in (previous, answer)):
            return HumanReview(replace(work, action="verify", reason="answer_conflict"), answer=previous)
        if not previous:
            progress = replace(work.progress, gains=frozenset())
            return HumanReview(replace(work, progress=progress, reason="decision_reused"))
    if not previous and problem not in work.progress.unresolved:
        return HumanReview(replace(work, action="verify", reason="invalid_question"))
    if previous or answer:
        return _review_answer(work, question, previous, answer)
    return _wait(work, question)


def _wait(work: ExecutionDecision, question: HumanQuestion) -> HumanReview:
    if not question.condition.strip() or question.resumable is not True:
        return HumanReview(replace(work, action="stop", reason="cannot_wait"))
    return HumanReview(replace(work, action="wait", reason="human_required"), question.condition)


def _review_answer(
    work: ExecutionDecision, question: HumanQuestion,
    previous: HumanAnswer | None, incoming: HumanAnswer | None,
) -> HumanReview:
    answer = incoming or previous
    invalid_abandon = answer.kind == "abandon" and question.optional is not True
    if (answer.problem != question.problem
            or answer.kind not in ("answer", "negative", "unknown", "refuse", "defer", "abandon")
            or (answer.kind == "answer" and not answer.meaning.strip())
            or invalid_abandon):
        return HumanReview(replace(work, action="verify", reason="invalid_answer"), answer=previous)
    if previous and previous != answer and previous.kind not in ("defer", "unknown"):
        return HumanReview(replace(work, action="verify", reason="answer_conflict"), answer=previous)
    if answer.kind == "defer" and (not question.condition.strip() or question.resumable is not True):
        return HumanReview(replace(work, action="stop", reason="cannot_wait"))
    return _apply(work, answer, answer != previous)


def _meaning(answer: HumanAnswer) -> str | None:
    if answer.kind == "negative":
        return "negative"
    return f"answer:{answer.meaning}" if answer.kind == "answer" else None


def _apply(work: ExecutionDecision, answer: HumanAnswer, applied: bool) -> HumanReview:
    progress = work.progress
    problem = answer.problem
    kind = answer.kind
    action = "stop"
    gains = frozenset()
    pending = progress.unresolved
    if kind in ("answer", "negative"):
        action = "continue"
        meaning = _meaning(answer)
        gains = frozenset({
            Finding(problem, "effective_decision", meaning), Finding(problem, "resolved"),
        }) - progress.facts
    elif kind == "defer":
        action = "wait"
    if kind in ("answer", "negative", "abandon"):
        pending = pending - {problem}
    updated = replace(
        progress, facts=progress.facts | gains, gains=gains, unresolved=pending,
        answers=frozenset(a for a in progress.answers if a.problem != problem) | {answer},
    )
    return HumanReview(replace(work, action=action, reason=kind, progress=updated),
                       answer=answer, applied=applied)


def keep_and_finish(
    accepted: ExecutionDecision, eligibility: Eligibility, basis: BasisCheck,
    result: Finding, *, independent: bool,
) -> ExecutionDecision:
    """创作者选择保留成果并结束时，逐项检查尚未交付的成果，不再允许探索。"""
    problem = result.problem
    scope = eligibility.scope & {problem.object_ref}
    work = check_basis(accepted, "write", replace(eligibility, scope=scope), basis).decision
    if work.action != "continue":
        return work
    if independent is not True:
        return replace(work, action="stop", reason="not_independent")
    if (result.kind != "verified_result" or result not in work.progress.facts
            or problem.goal != work.context.goal or problem.basis != work.context.basis
            or problem in work.progress.unresolved):
        return replace(work, action="verify", reason="unverified_result")
    return replace(work, action="deliver", reason="keep_verified")
