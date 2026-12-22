"""Run explicitly with python -m tests.api_phoenix against the local receiver."""

import time
import unittest
from uuid import uuid4

import httpx

from tests import simplification_baseline as baseline

HOST = "http://127.0.0.1:6006"
ENDPOINT = {"OTEL_EXPORTER_OTLP_TRACES_ENDPOINT": HOST + "/v1/traces"}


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
            for _ in range(12):
                records = client.get("/v1/projects/jellyfish/spans").raise_for_status().json()["data"]
                received = [s for s in records if s["context"]["trace_id"] == trace]
                if len(received) >= 2:
                    break
                time.sleep(.3)
        api, worker = sorted(received, key=lambda span: span["start_time"])
        self.assertEqual(api["context"]["span_id"], worker["parent_id"])
        self.assertLessEqual(api["end_time"], worker["start_time"])
        self.assertEqual(worker["attributes"]["request.id"], request_id)
        self.assertEqual(worker["name"], "task.execute")
        self.assertEqual(api["attributes"]["task.id"], worker["attributes"]["task.id"])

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
                    for _ in range(10):
                        time.sleep(.3)
                        records = client.get("/v1/projects/jellyfish/spans").raise_for_status().json()["data"]
                        received = [s for s in records if s["context"]["trace_id"] == trace]
                        if received:
                            break
                    self.assertEqual(bool(received), enabled)
                    if enabled:
                        self.assertEqual(received[0]["parent_id"], "1234567890abcdef")


if __name__ == "__main__":
    unittest.main()
