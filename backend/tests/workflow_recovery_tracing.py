"""独立验收受限调用及原提交恢复，不启用真实助手。"""

from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter

from app import observability
from app.standard_workflows import carriers
from tests.standard_workflows.test_collaboration import DRAFT, NOTE, READ, WRITE, collaborate
from tests.standard_workflows.test_entry import POLICY, review
from tests.standard_workflows.test_replay import B, replay


def observe(run):
    expected = run()
    sink = InMemorySpanExporter()
    provider = observability._provider("workflow", sink)
    try:
        with observability.trace_workflows(provider, nodes={"edit", "verify", "advance"}):
            assert run() == expected
    finally:
        provider.shutdown()
    spans = sink.get_finished_spans()
    assert all("private-marker" not in s.to_json() for s in spans)
    return spans


def restricted():
    effects, briefs, attempts = [], [], []
    flow, ctx, host = review(effects)
    entry = carriers.RestrictedEntry(flow, ctx, POLICY, host, "request1", visible=True)

    def receive(brief):
        briefs.append(brief)
        if brief.output == "candidate":
            return DRAFT
        attempts.append(entry.call({"action": "submit"}))
        return NOTE

    result = collaborate(receive, source="private-marker")
    assert [b.actions for b in briefs] == [WRITE, READ]
    denied, = attempts
    assert denied.decision.reason == "recursive_workflow" and denied.submission is None
    assert not effects
    allowed = entry.call({"action": "submit"})
    assert effects == [("核验", "甲")]
    return result, briefs, denied, allowed, effects


def test_restricted_calls():
    spans = observe(restricted)
    tools = [s for s in spans if s.name == "workflow.restricted"]
    assert [s.attributes["workflow.entry"] for s in tools] == ["recursive_workflow", "submit"]
    verify = next(s for s in spans if s.context == tools[0].parent)
    assert verify.attributes["workflow.node"] == "verify"
    assert verify.attributes["workflow.specialist"] == 1
    assert any(s.name == "workflow.run" and s.parent == tools[1].context for s in spans)


def test_lagging_graph_checks_checkpoint_and_links_existing_work():
    def lagging():
        events = []
        result = replay(events)
        assert events == ["B", "saved-b", "task-c"]
        assert not result.receipts
        return result

    spans = observe(lagging)
    resume = next(s for s in spans if s.name == "workflow.resume")
    lookup = next(s for s in spans if s.name == "workflow.lookup")
    run = next(s for s in spans if s.name == "workflow.run")
    assert lookup.parent == run.parent == resume.context
    assert lookup.end_time <= run.start_time
    assert lookup.attributes["workflow.checkpoint"] == "lookup"
    node = next(s for s in spans if s.attributes.get("workflow.node") == "advance")
    assert node.attributes["workflow.references"] == ("adoption", "task")
    assert "workflow.received" not in node.attributes


def test_ahead_graph_requires_effect_verification():
    def ahead():
        events = []
        result = replay(events, steps=(B,), adopted=False)
        assert events == ["done", None]
        assert result.decision.reason == "verify_effect" and not result.receipts
        return result

    spans = observe(ahead)
    resume = next(s for s in spans if s.name == "workflow.resume")
    assert resume.attributes["workflow.recovery"] == "verify_effect"
    assert all("workflow.received" not in s.attributes for s in spans)
