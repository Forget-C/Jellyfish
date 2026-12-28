"""Check actual Worker recovery with and without local OTLP export."""
from contextlib import closing
import json
import sqlite3

from tests.simplification_baseline import BACKEND, TEXT, wait_for, workload
from tests.agent_validation.simplification_recovery import run
from tests.output_tracing import attributes, receiver  # pylint: disable=unused-import


def check_recovery(receiver, mode, outcome):
    assert not (BACKEND / ".env").exists()
    endpoint, batches = receiver
    run(mode)
    task, call = run(mode, endpoint=endpoint)
    spans = [span for batch in batches for resource in batch.resource_spans
             for scope in resource.scope_spans for span in scope.spans
             if any(a.key == "task.id" and a.value.string_value == task for a in span.attributes)]
    execution, = [s for s in spans if s.name == "task.execute"]
    assert any(s.span_id == execution.parent_span_id and s.trace_id == execution.trace_id for s in spans)
    assert attributes(spans, "task.execute")["task.recovery"] == outcome
    assert attributes(spans, "task.execute")["task.call_id"] == call


def test_received(receiver):
    check_recovery(receiver, "received", "reused")


def test_unrecorded(receiver):
    check_recovery(receiver, "unsaved", "dispatch_unknown")


def cancel_in_flight(endpoint):
    def delayed(_request):
        response = client.post(path + "/cancel", json={}).raise_for_status()
        assert not response.json()["data"]["effective_immediately"]
        return "success"

    assert not (BACKEND / ".env").exists()
    with workload(delayed, endpoint, endpoint) as (client, database, requests, launch):
        body = dict(request_id="late", script_text=TEXT, chapter_id="chapter")
        route = "/api/v1/text/simplification/tasks"
        task = client.post(route, json=body).raise_for_status().json()["data"]["task_id"]
        path = f"/api/v1/film/tasks/{task}"
        worker = launch()
        wait_for(worker, lambda: client.get(path + "/status").json()["data"]["status"] == "cancelled")
        assert not client.get(path + "/result").json()["data"]["result"]
        assert client.post(route, json=body).json()["data"]["task_id"] == task
        assert len(requests) == 1
        with closing(sqlite3.connect(database)) as db:
            state = json.loads(db.execute("SELECT execution_progress FROM tasks").fetchone()[0])
        call, = state["calls"].values()
        assert call["status"] == "late" and "received" not in state
        for layer in state["layers"].values():
            assert layer["settled"] == dict(requests=1, input=120, output=30)
        return task, call["ref"]["call_id"]


def test_cancelled_receipt(receiver):
    endpoint, batches = receiver
    cancel_in_flight(None)
    task, call = cancel_in_flight(endpoint)
    spans = [span for batch in batches for resource in batch.resource_spans
             for scope in resource.scope_spans for span in scope.spans]
    execution = attributes(spans, "task.execute")
    assert execution["task.id"] == task
    assert execution["task.receipt"] == "late"
    assert execution["task.call_id"] == call


def test_before_send(receiver):
    check_recovery(receiver, "reserved", "dispatch_unknown")


def test_already_adopted(receiver):
    assert not (BACKEND / ".env").exists()
    endpoint, _ = receiver
    run("terminal")
    run("terminal", endpoint=endpoint)
