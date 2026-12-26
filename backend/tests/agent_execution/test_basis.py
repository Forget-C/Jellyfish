"""V1-16 依赖变化只影响相应范围。"""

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
B = ae.Problem("校对", "乙", "2", "交接", "v1", frozenset({"引用"}))
FIRST = ae.Finding(A, "verified_result", "old-task:1")
SECOND = ae.Finding(B, "verified_result", "old-task:2")
PROGRESS = ae.ExecutionProgress().observe(ae.ExecutionFeedback(
    BOTH, findings=(FIRST, SECOND, ae.Finding(A, "resolved"), ae.Finding(B, "resolved")),
))
WORK = replace(ae.admit(TASK, ae.ExecutionPolicy(2, 0, 0)), progress=PROGRESS)


@pytest.mark.parametrize(("change", "affected"), [
    ("描述", set()), ("原文", {"甲"}), ("身份决定", {"甲"}), ("引用", {"乙"}),
])
def test_dependencies_preserve_independent_sources(change, affected):
    facts = ae.BasisCheck(version_current=True, references_current=True, changed=frozenset({change}))
    result = ae.check_basis(WORK, "write", CURRENT, facts)
    assert result.decision.scope == (affected or BOTH)
    assert result.decision.action == ("verify" if affected else "continue")
    assert result.decision.reason == ("basis_changed" if affected else "basis_current")
    assert result.decision.progress.unresolved == {p for p in (A, B) if p.object_ref in affected}
    for finding in (FIRST, SECOND):
        assert (finding in result.decision.progress.facts) == (finding.problem.object_ref not in affected)
        assert (finding in result.regressions) == (finding.problem.object_ref in affected)


@pytest.mark.parametrize(("facts", "rights", "reason"), [
    ({"version_current": None}, {}, "version_unavailable"),
    ({"version_current": False}, {}, "version_changed"),
    ({"references_current": False}, {}, "references_invalid"),
    ({"terminal": True}, {}, "terminal"),
    ({}, {"access": False}, "access_denied"),
    ({}, {"approved": False}, "approval_denied"),
    ({}, {"current_claim": "expired"}, "claim_expired"),
])
def test_restored_text_still_requires_current_checks(facts, rights, reason):
    restored = replace(ae.BasisCheck(version_current=True, references_current=True), **facts)
    review = ae.check_basis(WORK, "write", replace(CURRENT, **rights), restored)
    assert review.decision.action in {"stop", "verify"}
    assert review.decision.reason == reason


def test_deleted_target_invalidates_its_results():
    facts = ae.BasisCheck(version_current=True, references_current=True, deleted=frozenset({"甲"}))
    result = ae.check_basis(WORK, "write", CURRENT, facts)
    assert result.decision.scope == {"甲"}
    assert (result.decision.action, result.decision.reason) == ("stop", "target_deleted")
    assert result.regressions == {FIRST}
    assert SECOND in result.decision.progress.facts


def test_own_receipt_advances_only_adopted_scope_and_exposes_regression():
    receipt = ae.AdoptionReceipt("op", "task", "task1", "甲", "v1", "v2", "receipt1")
    facts = ae.BasisCheck(
        version_current=True, references_current=True, changed=frozenset({"甲"}),
        revision="v2", receipt=receipt,
    )
    own = ae.check_basis(WORK, "write", CURRENT, facts)
    assert own.adopted == receipt
    assert own.decision.action == "continue"
    assert own.decision.scope == {"乙"}
    assert FIRST in own.decision.progress.facts
    for invalid in (None, replace(receipt, operation_id="other"), replace(receipt, scope="乙"),
                    replace(receipt, carrier="other"), replace(receipt, carrier_id="external"), replace(receipt, after="v3"),
                    replace(receipt, before="v0"), replace(receipt, receipt_id="")):
        review = ae.check_basis(WORK, "write", CURRENT, replace(facts, receipt=invalid))
        assert review.adopted is None
        assert review.decision.scope == {"甲"}
        assert review.decision.reason == "basis_changed"
    broken = ae.check_basis(WORK, "write", CURRENT, replace(facts, changed=frozenset({"甲", "引用"})))
    assert broken.adopted == receipt
    assert broken.regressions == {SECOND}
    assert broken.decision.progress.unresolved == {B}


@pytest.mark.parametrize("source", ["formal", "draft"])
def test_latest_business_comparison_protects_human_edits(source):
    facts = ae.BasisCheck(version_current=True, references_current=True, source=source)
    for change, reason in [
        ({"version_current": False}, "version_changed"),
        ({"human_edits": frozenset({"甲"})}, "human_edit"),
    ]:
        review = ae.check_basis(WORK, "write", CURRENT, replace(facts, **change))
        assert review.decision.action != "continue"
        assert review.decision.reason == reason
        if "human_edits" in change:
            assert review.decision.scope == {"甲"}
            assert SECOND in review.decision.progress.facts


@pytest.mark.parametrize(("model", "action", "reason"), [
    (None, "verify", "model_unavailable"),
    ({"enabled": False}, "stop", "model_disabled"),
    ({"current": "other"}, "verify", "model_changed"),
    ({"credentials_changed": True}, "verify", "service_unverified"),
    ({"credentials_changed": True, "service_matches": True}, "verify", "config_unverified"),
    ({"credentials_changed": True, "service_matches": True, "config_matches": True},
     "continue", "basis_current"),
])
def test_dispatch_requires_current_model_and_service(model, action, reason):
    state = ae.ModelCheck("model", "model", True)
    facts = ae.BasisCheck(
        version_current=True, references_current=True,
        model=None if model is None else replace(state, **model),
    )
    decision = ae.check_basis(WORK, "dispatch", CURRENT, facts).decision
    assert (decision.action, decision.reason) == (action, reason)


def test_receipt_cannot_hide_other_changes_to_its_own_dependencies():
    facts = ae.BasisCheck(
        version_current=True, references_current=True, changed=frozenset({"甲", "身份决定"}),
        revision="v2", receipt=ae.AdoptionReceipt("op", "task", "task1", "甲", "v1", "v2", "r1"),
    )
    review = ae.check_basis(WORK, "write", CURRENT, facts)
    assert review.decision.action == "verify"
    assert review.regressions == {FIRST}
