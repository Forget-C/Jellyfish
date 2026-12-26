"""V1-14 按问题独立核对人工决定。"""

from dataclasses import replace

import pytest

from app import agent_execution as ae
from app.core.identity import Principal


WRITER = Principal(
    user={"user_id": "writer", "display_name": "创作者"},
    membership={"tenant_id": "studio", "is_tenant_admin": False},
)
BOTH = frozenset({"甲", "乙"})
TASK = ae.ExecutionContext(
    WRITER, "task", "task1", "op", "校对", BOTH, "v1", BOTH, claim_id="worker",
)
CURRENT = ae.Eligibility(
    principal=WRITER, operation_id="op", scope=BOTH, current_claim="worker",
    approved=True, access=True, edit=True,
)
A = ae.Problem("校对", "甲", "1", "身份", "v1", frozenset({"原文", "身份决定"}))
B = ae.Problem("校对", "乙", "2", "交接", "v1")
WORK = replace(
    ae.admit(TASK, ae.ExecutionPolicy(2, 0, 0)),
    progress=ae.ExecutionProgress(unresolved=frozenset({A, B})),
)
BASIS = ae.BasisCheck(version_current=True, references_current=True)
QUESTION = ae.HumanQuestion(A, "确认身份", True)


@pytest.mark.parametrize("condition,resumable,action", [
    ("确认身份", True, "wait"), (" ", True, "stop"), ("确认身份", False, "stop"),
])
def test_only_wait_for_a_concrete_remedy(condition, resumable, action):
    question = ae.HumanQuestion(A, condition, resumable)
    result = ae.check_human(WORK, CURRENT, BASIS, question)
    assert result.decision.action == action
    assert result.decision.scope == {"甲"}
    assert result.condition == (condition if action == "wait" else None)
    assert B in result.decision.progress.unresolved


@pytest.mark.parametrize("kind,action", [
    ("answer", "continue"), ("negative", "continue"), ("unknown", "stop"),
    ("refuse", "stop"), ("defer", "wait"), ("abandon", "stop"),
])
def test_recheck_decision_from_another_entry_without_asking_again(kind, action):
    question = replace(QUESTION, optional=kind == "abandon")
    answer = ae.HumanAnswer(A, kind, "角色一" if kind == "answer" else "")
    result = ae.check_human(WORK, CURRENT, BASIS, question, answer)
    assert result.applied and result.answer == answer
    assert (result.decision.action, result.decision.reason) == (action, kind)
    progress = result.decision.progress
    assert progress.unresolved == ({B} if kind in ("answer", "negative", "abandon") else {A, B})
    assert bool(progress.gains) == (kind in ("answer", "negative"))
    resumed = replace(WORK, progress=progress.observe(ae.ExecutionFeedback(frozenset())))
    for incoming in (None, answer):
        replay = ae.check_human(resumed, CURRENT, BASIS, question, incoming)
        assert replay.answer == answer and not replay.applied
        assert replay.decision.action == action
        assert replay.condition is None
        assert not replay.decision.progress.gains


@pytest.mark.parametrize("answer", [
    ae.HumanAnswer(B, "negative"), ae.HumanAnswer(replace(A, basis="old"), "negative"),
    ae.HumanAnswer(A, "answer", " "), ae.HumanAnswer(A, "abandon"),
    ae.HumanAnswer(A, "extend"), ae.HumanAnswer(A, "accept_risk"), ae.HumanAnswer(A, "resend"),
])
def test_each_item_must_match_a_live_question_and_its_own_authority(answer):
    result = ae.check_human(WORK, CURRENT, BASIS, QUESTION, answer)
    assert result.decision.action == "verify" and not result.applied
    assert result.decision.progress == WORK.progress


def test_independent_answers_preserve_previous_conclusion_against_conflict():
    first = ae.check_human(WORK, CURRENT, BASIS, QUESTION, ae.HumanAnswer(A, "negative"))
    resumed = replace(WORK, progress=first.decision.progress)
    other = ae.check_human(resumed, CURRENT, BASIS, ae.HumanQuestion(B, "确认交接", True),
                           ae.HumanAnswer(B, "answer", "交接完成"))
    assert other.applied and not other.decision.progress.unresolved
    conflict = ae.check_human(replace(WORK, progress=other.decision.progress), CURRENT, BASIS,
                              QUESTION, ae.HumanAnswer(A, "answer", "角色二"))
    assert conflict.decision.reason == "answer_conflict"
    assert conflict.answer == first.answer and not conflict.applied
    assert conflict.decision.progress.answers == {first.answer, other.answer}
    changed = ae.check_human(resumed, CURRENT, replace(BASIS, changed=frozenset({"原文"})), QUESTION)
    assert changed.decision.reason == "basis_changed"
    assert not changed.decision.progress.answers and not changed.answer


def test_deferred_question_can_be_answered_later():
    deferred = ae.check_human(WORK, CURRENT, BASIS, QUESTION, ae.HumanAnswer(A, "defer"))
    resumed = replace(WORK, progress=deferred.decision.progress)
    answer = ae.HumanAnswer(A, "negative")
    done = ae.check_human(resumed, CURRENT, BASIS, QUESTION, answer)
    assert done.applied and done.decision.progress.answers == {answer}


@pytest.mark.parametrize("cancelled,independent,action,reason", [
    ("task1", True, "stop", "task_cancelled"),
    (None, True, "deliver", "keep_verified"),
    (None, False, "stop", "not_independent"),
])
def test_keep_and_finish_only_delivers_independent_verified_work(cancelled, independent, action, reason):
    result = ae.Finding(A, "verified_result", "稿一")
    progress = WORK.progress.observe(ae.ExecutionFeedback(
        frozenset({"甲"}), findings=(result, ae.Finding(A, "resolved")),
    ))
    review = ae.keep_and_finish(
        replace(WORK, progress=progress), replace(CURRENT, cancelled_task=cancelled),
        BASIS, result, independent=independent,
    )
    assert (review.action, review.reason, review.scope) == (action, reason, {"甲"})
    assert review.progress == progress


@pytest.mark.parametrize("problem", [replace(A, location=""), replace(A, basis="old"), B])
def test_invalid_or_no_longer_pending_question_rejects_old_answer(problem):
    work = replace(WORK, progress=ae.ExecutionProgress(unresolved=frozenset({A})))
    review = ae.check_human(work, CURRENT, BASIS, replace(QUESTION, problem=problem),
                            ae.HumanAnswer(problem, "negative"))
    assert review.decision.reason == "invalid_question" and not review.applied


def test_business_decision_already_in_progress_prevents_another_prompt():
    existing = ae.Finding(A, "effective_decision", "角色一")
    progress = WORK.progress.observe(ae.ExecutionFeedback(frozenset(), findings=(existing,)))
    resumed = replace(WORK, progress=progress)
    review = ae.check_human(resumed, CURRENT, BASIS, QUESTION)
    assert review.decision.reason == "decision_reused" and not review.applied
    conflict = ae.check_human(resumed, CURRENT, BASIS, QUESTION, ae.HumanAnswer(A, "negative"))
    assert conflict.decision.reason == "answer_conflict" and not conflict.applied
    assert conflict.decision.progress == progress


@pytest.mark.parametrize("kind", ["defer", "unknown"])
def test_business_decision_supersedes_temporary_answer_after_wait(kind):
    previous = ae.check_human(WORK, CURRENT, BASIS, QUESTION, ae.HumanAnswer(A, kind))
    decision = ae.Finding(A, "effective_decision", "answer:角色一")
    progress = previous.decision.progress.observe(ae.ExecutionFeedback(frozenset(), findings=(decision,)))
    resumed = replace(WORK, progress=progress)
    review = ae.check_human(resumed, CURRENT, BASIS, QUESTION)
    assert review.decision.reason == "decision_reused"
    assert not review.applied and not review.condition and not review.decision.progress.gains
    conflict = ae.check_human(resumed, CURRENT, BASIS, QUESTION, ae.HumanAnswer(A, "negative"))
    assert conflict.decision.reason == "answer_conflict"


@pytest.mark.parametrize("changes,basis,reason", [
    ({"current_claim": "replacement"}, BASIS, "claim_expired"),
    ({"principal": None}, BASIS, "identity_unavailable"),
    ({"approved": False}, BASIS, "approval_denied"),
    ({}, replace(BASIS, terminal=True), "terminal"),
    ({}, replace(BASIS, changed=frozenset({"原文"})), "basis_changed"),
])
def test_answer_does_not_restore_old_authority(changes, basis, reason):
    waiting = ae.check_human(WORK, CURRENT, BASIS, QUESTION)
    resumed = replace(WORK, progress=waiting.decision.progress)
    result = ae.check_human(resumed, replace(CURRENT, **changes), basis, QUESTION, ae.HumanAnswer(A, "negative"))
    assert result.decision.reason == reason
    assert not result.applied and not result.decision.progress.answers
