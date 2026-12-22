"""Explicit synthetic long-text check against the local receiver."""

import time
from uuid import uuid4

import httpx

from tests import simplification_baseline as baseline
from tests.api_phoenix import ENDPOINT, HOST


def test_long_text(monkeypatch, capfd):
    trace = uuid4().hex
    request_id = str(uuid4())
    private = "https://private-marker.invalid/photo?signature=test-marker&preview_token=preview-marker"
    media = "data:image/png;base64,cHJpdmF0ZS1tYXJrZXI="
    text = "雨" * 131073 + private + media
    monkeypatch.setattr(baseline, "TEXT", text)
    expected = baseline.run_case("success", request_id=request_id)
    actual = baseline.run_case("success", api_env=ENDPOINT, worker_env=ENDPOINT, request_id=request_id, headers={
        "traceparent": f"00-{trace}-1234567890abcdef-01", "cookie": "session=cookie-marker",
    })
    assert actual == expected
    assert actual["task_status"] == "succeeded" and len(actual["requests"]) == 1
    with httpx.Client(base_url=HOST, trust_env=False) as client:
        for _ in range(20):
            records = client.get("/v1/projects/jellyfish/spans", params={"limit": 100}).raise_for_status().json()["data"]
            received = [s for s in records if s["context"]["trace_id"] == trace]
            if any(s.get("span_kind") == "LLM" for s in received):
                break
            time.sleep(.3)
    assert any(s.get("span_kind") == "LLM" for s in received)
    assert any(s["attributes"].get("request.id") == request_id for s in received)
    for record in received:
        assert len(record["attributes"]) <= 512
        assert all(len(str(value)) <= 131072 for value in record["attributes"].values())
        assert len(record.get("events") or []) <= 128
    out, err = capfd.readouterr()
    assert not any(value in str(received) + out + err for value in ("-marker", "cHJpdmF0ZS1tYXJrZXI=", "雨" * 100))
