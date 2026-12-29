"""Compare synthetic settlements independently of loopback OTLP receipts."""
from contextlib import closing
import json
import sqlite3

from tests.agent_validation.lab_text_trial import _submit
from tests.agent_validation.lab_usage import _metered
from tests.output_tracing import receiver  # pylint: disable=unused-import
from tests.simplification_baseline import BACKEND, workload


def trials(endpoint):
    assert not (BACKEND / ".env").exists()
    with workload(None, api_env=endpoint, provider_handler=_metered) as (client, database, requests, _):
        session = client.post("/api/v1/studio/experiment-sessions", json={"lab_type": "text"}).json()["data"]["id"]
        url = "/api/v1/studio/chat/sessions/text/" + session
        cases = ["split", "partial", "none"]
        for case in cases:
            # The trial helper also repeats each completed submission with its original idempotency key.
            assert _submit(client, url, case, "model", case)["type"] == "turn.completed"
        assert [r["messages"][0]["content"] for r in requests] == cases
        with closing(sqlite3.connect(database)) as db:
            calls = []
            for row, in db.execute("SELECT payload FROM experiment_messages WHERE role='user' ORDER BY sequence"):
                call, = json.loads(row)["_execution_progress"]["calls"].values()
                calls.append((call["settled"], call["reserved"], call["usage"]))
        assert calls[0][0] == {"requests": 1, "input": 8, "output": 0}
        assert calls[1][1]["output"] > 0
        assert calls[2][2]["source"] == "utf8_bytes"
        return calls


def test_stream_usage(receiver):
    endpoint, batches = receiver
    baseline = trials(None)
    assert trials(endpoint) == baseline
    reports = []
    for batch in batches:
        for resource in batch.resource_spans:
            for scope in resource.scope_spans:
                for span in scope.spans:
                    counts = {a.key.removeprefix("llm.token_count."): a.value.int_value for a in span.attributes
                              if a.key.startswith("llm.token_count.")}
                    assert not any("cost" in a.key for a in span.attributes)
                    if span.name == "model.invoke":
                        reports.append(counts)
                    else:
                        assert not counts
    assert reports == [{"prompt": 8, "completion": 0, "prompt_details.cache_read": 3}, {"prompt": 0}, {}]
