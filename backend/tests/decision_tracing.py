"""独立导出验收。共享执行规则仍以实际回执及接收方为准。"""

import pytest

from app import agent_execution as ae
from tests.standard_workflows import test_metering as metering
from tests.standard_workflows.test_resource_limits import constrained, REVIEW
from tests.standard_workflows import test_retries as retries
from tests.workflow_recovery_tracing import observe


@pytest.mark.parametrize("change,reason", [("complete", "goal_met"), ("wording", "no_progress")])
def test_same_empty_receipts(change, reason):
    spans = observe(lambda: retries.test_reentry_requires_new_evidence_and_outstanding_work(change))
    decision, = [s for s in spans if s.name == "workflow.decision"]
    assert decision.attributes["workflow.reason"] == reason


@pytest.mark.parametrize("scope,limit,held,planned,need,reason", [
    ("task", 8, 0, 0, 4, "exhausted"),
    ("operation", 4, 0, 0, 1, "exhausted"),
    ("operation", 5, 1, 0, 1, "verify"),
    ("operation", 5, 0, 1, 1, "protected"),
])
def test_budget(scope, limit, held, planned, need, reason):
    def blocked():
        received = []
        total = ae.BudgetLayer({"requests": limit}, {"requests": 4}, {"requests": held})
        item = constrained(received, total, plan={"review": REVIEW} if planned else {},
                           joint_required={"requests": need})
        result, = metering.run(item)
        assert not received and result.decision.reason == reason
        return result.decision.capacity.checks[scope, "requests"]

    spans = observe(blocked)
    decision, = [s for s in spans if s.name == "workflow.decision"]
    assert decision.attributes["workflow.reason"] == reason
    assert decision.attributes["workflow.limits"] == (f"{scope}.requests.{reason}",)
    if planned:
        assert decision.attributes["workflow.planned"] == ("operation.requests=1", "task.requests=1")


def test_delegation():
    spans = observe(metering.test_delegated_joint_work_checks_limit_before_first_request)
    decision, = [s for s in spans if s.name == "workflow.decision"]
    assert decision.attributes["workflow.limits"] == ("delegation:2.requests.exhausted",)


@pytest.mark.parametrize("case,reason", [
    (metering.test_metered_diagnosis_limits_actual_delivery, "unresolved"),
    (metering.test_ordinary_receipts_only_settle_once, "received"),
])
def test_saved_receipt_does_not_imply_completion(case, reason):
    spans = observe(case)
    decision, = [s for s in spans if s.name == "workflow.decision"]
    assert decision.attributes["workflow.reason"] == reason
