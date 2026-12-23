"""Explicit local acceptance for receipt replay and execution isolation."""

import json
import sqlite3
from contextlib import closing
import unittest
from threading import Barrier, Event
from uuid import uuid4

import httpx

from tests.api_phoenix import HOST, ENDPOINT
from tests.simplification_baseline import TEXT, RESULT, wait_for, workload

ROUTE = "/api/v1/text/simplification/tasks"


def submit(client, path, body, trace):
    headers = {"traceparent": f"00-{trace}-1234567890abcdef-01"}
    response = client.post(path, json=body, headers=headers).raise_for_status()
    return response.json()["data"]


def result(client, worker, task):
    path = f"/api/v1/film/tasks/{task}"
    wait_for(worker, lambda: client.get(path + "/status").json()["data"]["status"] in {"failed", "succeeded"})
    return client.get(path + "/result").raise_for_status().json()["data"]


def received():
    with httpx.Client(base_url=HOST, trust_env=False) as client:
        return client.get("/v1/projects/jellyfish/spans", params={"limit": 500}).raise_for_status().json()["data"]


class Continuity(unittest.TestCase):
    def check_execution(self, spans, trace, task, request):
        jobs = [s for s in spans if s["attributes"].get("task.id") == task and "operation.name" in s["attributes"]
                and "http.route" not in s["attributes"]]
        self.assertEqual(len(jobs), 1)
        job = jobs[0]
        self.assertEqual(job["context"]["trace_id"], trace)
        self.assertEqual(job["attributes"].get("request.id"), request)
        self.assertTrue(any(s["context"]["span_id"] == job["parent_id"] and s["context"]["trace_id"] == trace
                            and s["attributes"].get("task.id") == task and "http.route" in s["attributes"]
                            for s in spans))
        return job

    def test_resume_budget(self):
        path = "/api/v1/studio/chapters/drafts/analysis/tasks"
        with workload("failure", ENDPOINT, ENDPOINT) as (client, database, requests, launch):
            jobs = []
            for used in (2, 3):
                trace = uuid4().hex
                body = dict(request_id=str(uuid4()), project_id="project", draft_id=str(uuid4()), raw_text=TEXT)
                task = submit(client, path, body, trace)["task_id"]
                jobs.append((trace, task, body["request_id"]))
                # Simulate a committed, safe checkpoint from a previous Worker in this disposable DB.
                state = dict(request_state="ready", budget_usage={"requests": used}, used_seconds=10)
                with closing(sqlite3.connect(database)) as db, db:
                    updated = db.execute(
                        "UPDATE tasks SET status='running', stage='submitting', worker_instance_id='previous', "
                        "storyboard_interaction=? WHERE id=? AND status='queued'",
                        (json.dumps(state), task),
                    )
                    self.assertEqual(updated.rowcount, 1)
            worker = launch()
            for (_, task, _), code in zip(jobs, ("submission_failed", "chapter_budget_exhausted"), strict=True):
                output = result(client, worker, task)
                self.assertEqual(output["task_id"], task)
                self.assertEqual(output["error_code"], code)
            self.assertEqual(len(requests), 1)
            self.assertIn("模型请求 2/3", json.dumps(requests, ensure_ascii=False))
        spans = received()
        for job in jobs:
            self.check_execution(spans, *job)

    def test_interleaved(self):
        barrier = Barrier(2, timeout=10)
        traces = [uuid4().hex for _ in range(3)]
        bodies = [dict(request_id=str(uuid4()), script_text=text) for text in (TEXT, "故障样本。", "下一项。")]

        def respond(payload):
            content = json.dumps(payload, ensure_ascii=False)
            if "下一项" in content:
                return "success"
            if not barrier.broken and len(requests) <= 2:
                barrier.wait()
            return "failure" if "故障样本" in content else "success"

        with workload(respond, ENDPOINT, ENDPOINT) as (client, _, requests, launch):
            first, second = [submit(client, ROUTE, body, trace)["task_id"]
                             for body, trace in zip(bodies[:2], traces)]
            self.assertEqual(submit(client, ROUTE, bodies[0], traces[2])["task_id"], first)
            worker = launch()
            self.assertEqual(result(client, worker, first)["result"], RESULT)
            self.assertEqual(result(client, worker, second)["error_code"], "submission_failed")
            last = submit(client, ROUTE, bodies[2], "invalid")["task_id"]
            self.assertEqual(result(client, worker, last)["result"], RESULT)
            self.assertEqual(len(requests), 4)
            self.assertFalse(barrier.broken)
        spans = received()
        jobs = [self.check_execution(spans, trace, task, body["request_id"])
                for trace, task, body in zip(traces, (first, second), bodies)]
        self.assertLess(max(job["start_time"] for job in jobs), min(job["end_time"] for job in jobs))
        api, = [s for s in spans if s["attributes"].get("task.id") == last and "http.route" in s["attributes"]]
        self.assertIsNone(api.get("parent_id"))
        self.assertNotIn(api["context"]["trace_id"], traces)
        self.check_execution(spans, api["context"]["trace_id"], last, bodies[2]["request_id"])

    def test_interrupted(self):
        entered, release = Event(), Event()

        def hold(payload):
            if entered.is_set():
                return "success"
            entered.set()
            release.wait(15)
            return None

        trace, queued_trace = uuid4().hex, uuid4().hex
        body = dict(request_id=str(uuid4()), script_text=TEXT)
        queued = dict(request_id=str(uuid4()), script_text="下一项。")
        with workload(hold, ENDPOINT, ENDPOINT) as (client, _, requests, launch):
            original = submit(client, ROUTE, body, trace)["task_id"]
            worker = launch()
            try:
                self.assertTrue(entered.wait(20))
                worker.kill()
                worker.wait(timeout=5)
            finally:
                release.set()
            task = submit(client, ROUTE, queued, queued_trace)["task_id"]
            replacement = launch()
            failed = result(client, replacement, original)
            self.assertEqual(failed["task_id"], original)
            self.assertEqual(failed["error_code"], "execution_interrupted")
            self.assertEqual(result(client, replacement, task)["result"], RESULT)
            self.assertEqual(len(requests), 2)
            self.assertIn("下一项", json.dumps(requests[1], ensure_ascii=False))
        self.check_execution(received(), queued_trace, task, queued["request_id"])

    def test_retry(self):
        a, b, c, d = [uuid4().hex for _ in range(4)]
        body = dict(chapter_id="chapter", request_id=str(uuid4()), script_text=TEXT)
        retry = dict(request_id=str(uuid4()))
        with workload("success", ENDPOINT, ENDPOINT) as (client, _, requests, launch):
            origin = submit(client, ROUTE, body, a)["task_id"]
            self.assertEqual(submit(client, ROUTE, body, b)["task_id"], origin)
            self.assertEqual(client.post(ROUTE, json={**body, "script_text": "改文"}).status_code, 409)
            worker = launch()
            self.assertEqual(result(client, worker, origin)["result"], RESULT)
            path = f"/api/v1/studio/chapters/chapter/simplification/tasks/{origin}/retry"
            child = submit(client, path, retry, c)["task_id"]
            self.assertNotEqual(child, origin)
            replay = submit(client, path, retry, d)
            self.assertTrue(replay["reused"])
            self.assertEqual(replay["task_id"], child)
            output = result(client, worker, child)
            self.assertEqual(output["result"], RESULT)
            self.assertEqual(len(requests), 2)
            self.assertEqual(requests[0], requests[1])
            public = json.dumps([output, requests, replay])
            for value in ("traceparent", a, b, c, d):
                self.assertNotIn(value, public)
        spans = received()
        for replay_trace, task, request in ((b, origin, body["request_id"]), (d, child, retry["request_id"])):
            rows = [s for s in spans if s["context"]["trace_id"] == replay_trace]
            api, = [s["attributes"] for s in rows if "http.route" in s["attributes"]]
            self.assertEqual(api.get("task.id"), task)
            self.assertEqual(api.get("request.id"), request)
            self.assertFalse(any("task.id" in s["attributes"] and "http.route" not in s["attributes"]
                                 for s in rows))
        self.check_execution(spans, a, origin, body["request_id"])
        self.check_execution(spans, c, child, retry["request_id"])


if __name__ == "__main__":
    unittest.main()
