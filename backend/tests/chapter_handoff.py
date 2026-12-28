"""Explicit independent reception check for saved chapter analysis."""

from hashlib import sha256
import json
import re
import unittest
from uuid import uuid4

import httpx

from tests import simplification_baseline as baseline
from tests.agent_validation.controlled import CHAPTER
from tests.api_phoenix import ENDPOINT, HOST, poll_trace
from tests.continuity_phoenix import result, submit


class ChapterHandoff(unittest.TestCase):
    def run_analysis(self, request, trace, endpoint):
        with baseline.workload("success", endpoint, endpoint) as (client, _, requests, launch):
            version = client.get(CHAPTER).raise_for_status().json()["data"]["basis_version"]
            client.patch(CHAPTER, json=dict(raw_text=baseline.TEXT, expected_basis_version=version)).raise_for_status()
            path = CHAPTER + "/analysis/tasks"
            body = dict(request_id=request)
            first = submit(client, path, body, trace)
            task = first["task_id"]
            replay = submit(client, path, body, uuid4().hex)
            self.assertEqual(task, replay["task_id"])
            self.assertFalse(requests)
            output = result(client, launch(), task)
            self.assertEqual(output["task_id"], task)
            self.assertEqual(len(requests), 1)
            public = json.dumps([first, replay, output, requests])
            self.assertNotIn("traceparent", public)
            self.assertNotIn(trace, public)
            # The synthetic simplification reply is intentionally invalid for analysis.
            self.assertEqual(output["status"], "failed")
            self.assertEqual(output["error_code"], "directing_output_invalid")
            usage = output["usage"]
            for layer in (usage, usage["plan"], usage["stages"]["initial"]):
                layer.pop("elapsed_ms")
            plan = usage["plan"]
            self.assertEqual((plan["requests"], plan["input_tokens"], plan["output_tokens"]), (1, 120, 30))
            # Live budget clocks also affect the prompt byte estimate. Compare actual usage above.
            output["result"].pop("budget")
            message = requests[0]["messages"][0]
            message["content"] = re.sub(r'"seconds": \d+\.\d+', '"seconds": <clock>', message["content"])
            digest = sha256(json.dumps(requests, sort_keys=True).encode()).hexdigest()
        return task, (output["result"], output["error"], usage, digest)

    def test_handoff(self):
        trace, request = uuid4().hex, str(uuid4())
        _, expected = self.run_analysis(request, trace, None)
        task, actual = self.run_analysis(request, trace, ENDPOINT)
        self.assertEqual(actual, expected)
        with httpx.Client(base_url=HOST, trust_env=False) as client:
            spans = poll_trace(client, trace, lambda items: (
                any("http.route" in item["attributes"] for item in items)
                and any(item["name"] == "thread.execute" for item in items)
            ))
        api, = [s for s in spans if "http.route" in s["attributes"]]
        self.assertEqual(api["attributes"]["task.id"], task)
        self.assertEqual(api["attributes"]["operation.id"], task)
        worker, = [s for s in spans if s["name"] == "task.execute"]
        self.assertEqual(worker["attributes"]["task.id"], task)
        self.assertEqual(worker["attributes"]["operation.id"], task)
        self.assertEqual(worker["attributes"]["request.id"], request)
        self.assertEqual(worker["parent_id"], api["context"]["span_id"])
        self.assertLessEqual(api["end_time"], worker["start_time"])
        self.assertTrue(any(s["name"] == "thread.execute" and s["parent_id"] == worker["context"]["span_id"]
                            for s in spans))
