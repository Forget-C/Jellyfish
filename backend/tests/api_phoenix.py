"""Run explicitly with python -m tests.api_phoenix against the local receiver."""

import time
import unittest
from uuid import uuid4

import httpx

from tests import simplification_baseline as baseline

HOST = "http://127.0.0.1:6006"
ENDPOINT = {"OTEL_EXPORTER_OTLP_TRACES_ENDPOINT": HOST + "/v1/traces"}


def poll_trace(client, trace, ready=bool, retries=12):
    """Wait for the expected spans from this synthetic request only."""
    for _ in range(retries):
        records = client.get("/v1/projects/jellyfish/spans", params={"limit": 100}).raise_for_status().json()["data"]
        received = [s for s in records if s["context"]["trace_id"] == trace]
        if ready(received):
            break
        time.sleep(.3)
    return received


def has_model(records):
    return any(s.get("span_kind") == "LLM" for s in records)


def attempts(records):
    return [s for s in records if "http.request.method" in s["attributes"] and "http.route" not in s["attributes"]]


class Reception(unittest.TestCase):
    def test_handoff(self):
        trace = uuid4().hex
        request_id = str(uuid4())
        expected = baseline.run_case("success", request_id=request_id)
        actual = baseline.run_case("success", api_env=ENDPOINT, worker_env=ENDPOINT, request_id=request_id, headers={
            "traceparent": f"00-{trace}-1234567890abcdef-01",
        })
        self.assertEqual(expected, actual)
        with httpx.Client(base_url=HOST, trust_env=False) as client:
            received = poll_trace(client, trace, has_model)
        api, = [s for s in received if "http.route" in s["attributes"]]
        worker, = [s for s in received if s["name"] == "task.execute"]
        thread, = [s for s in received if s.get("span_kind") == "CHAIN"]
        model, = [s for s in received if s.get("span_kind") == "LLM"]
        http, = [s for s in received if s.get("parent_id") == model["context"]["span_id"]]
        for parent, child in ((worker, thread), (thread, model), (model, http)):
            self.assertEqual(parent["context"]["span_id"], child["parent_id"])
        self.assertEqual(http["attributes"]["http.response.status_code"], 200)
        counts = [(k, v) for s in received for k, v in s["attributes"].items() if k.startswith("llm.token_count.")]
        self.assertCountEqual(counts, [
            ("llm.token_count.prompt", 120), ("llm.token_count.completion", 30), ("llm.token_count.total", 150),
        ])
        self.assertEqual(api["context"]["span_id"], worker["parent_id"])
        self.assertLessEqual(api["end_time"], worker["start_time"])
        self.assertEqual(worker["attributes"]["request.id"], request_id)
        self.assertEqual(worker["name"], "task.execute")
        self.assertEqual(api["attributes"]["task.id"], worker["attributes"]["task.id"])

    def test_usage(self):
        with httpx.Client(base_url=HOST, trust_env=False) as client:
            for case in ("cached", "zero", "missing", "invalid", "failure"):
                with self.subTest(case=case):
                    expected = baseline.run_case(case)
                    trace = uuid4().hex
                    actual = baseline.run_case(case, api_env=ENDPOINT, worker_env=ENDPOINT, headers={
                        "traceparent": f"00-{trace}-1234567890abcdef-01",
                    })
                    self.assertEqual(expected, actual)
                    count = len(expected["requests"])
                    received = poll_trace(client, trace, lambda records: len(attempts(records)) == count)
                    self.assertEqual(len(attempts(received)), count)
                    usage = [(k, v) for s in received for k, v in s["attributes"].items()
                             if k.startswith(("llm.token_count.", "llm.cost."))]
                    self.assertCountEqual(usage, [
                        ("llm.token_count.prompt", 0), ("llm.token_count.prompt_details.cache_read", 0),
                    ] if case == "zero" else [
                        ("llm.token_count.prompt", 120), ("llm.token_count.completion", 30),
                        ("llm.token_count.total", 150), ("llm.token_count.prompt_details.cache_read", 40),
                    ] if case == "cached" else [])

    def test_legacy_handoff(self):
        expected = baseline.run_case("success")
        for corrupt in (False, True):
            request_id = str(uuid4())
            actual = baseline.run_case(
                "success", request_id=request_id, worker_env=ENDPOINT, corrupt_context=corrupt,
            )
            self.assertEqual(expected, actual)
            with httpx.Client(base_url=HOST, trust_env=False) as client:
                for _ in range(12):
                    records = client.get("/v1/projects/jellyfish/spans").raise_for_status().json()["data"]
                    jobs = [s for s in records if s["name"] == "task.execute"
                            and s["attributes"].get("request.id") == request_id]
                    if jobs:
                        break
                    time.sleep(.3)
            self.assertEqual(len(jobs), 1)
            self.assertIsNone(jobs[0].get("parent_id"))

    def test_acceptance(self):
        with httpx.Client(base_url=HOST, trust_env=False) as client:
            for case in ("success", "failure"):
                expected = baseline.run_case(case)
                for options, enabled in [
                    (ENDPOINT, True),
                    ({**ENDPOINT, "OTEL_SDK_DISABLED": ""}, True),
                    ({**ENDPOINT, "OTEL_SDK_DISABLED": "false"}, True),
                    ({"OTEL_EXPORTER_OTLP_TRACES_ENDPOINT": "bad-private-marker"}, False),
                    ({}, False),
                    ({**ENDPOINT, "OTEL_SDK_DISABLED": "TrUe"}, False),
                ]:
                    trace = uuid4().hex
                    actual = baseline.run_case(case, api_env=options, headers={
                        "traceparent": f"00-{trace}-1234567890abcdef-01",
                    })
                    self.assertEqual(expected, actual)
                    received = poll_trace(client, trace, retries=10)
                    self.assertEqual(bool(received), enabled)
                    if enabled:
                        self.assertEqual(received[0]["parent_id"], "1234567890abcdef")


if __name__ == "__main__":
    unittest.main()
