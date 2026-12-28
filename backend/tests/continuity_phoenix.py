"""Explicit local acceptance for receipt replay and execution isolation."""

import json
import sqlite3
from contextlib import closing
from hashlib import sha256
import unittest
from threading import Barrier, Event
from uuid import uuid4

import httpx

from tests.agent_validation.controlled import CHAPTER, provider
from tests.agent_validation.handover import candidate, inputs, passage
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

    def test_cancel(self):
        first, cancel = uuid4().hex, uuid4().hex
        with workload("success", ENDPOINT, ENDPOINT) as (client, _, requests, _):
            task = submit(client, ROUTE, dict(request_id=str(uuid4()), script_text=TEXT), first)["task_id"]
            receipt = submit(client, f"/api/v1/film/tasks/{task}/cancel", dict(reason="撤回授权"), cancel)
            self.assertTrue(receipt["effective_immediately"])
            self.assertEqual(receipt["status"], "cancelled")
            self.assertFalse(requests)
        api, = [s for s in received() if s["context"]["trace_id"] == cancel and "http.route" in s["attributes"]]
        self.assertEqual(api["attributes"].get("task.id"), task)
        self.assertNotIn("撤回授权", json.dumps(api, ensure_ascii=False))

    def test_reanalysis(self):
        traces = [uuid4().hex, uuid4().hex]
        attempts = []
        with workload(iter([(None, 429)] * 2), ENDPOINT, ENDPOINT, provider_handler=provider) as (
                client, _, receipts, launch):
            version = client.get(CHAPTER).json()["data"]["basis_version"]
            client.patch(CHAPTER, json=dict(raw_text=inputs().raw_text, expected_basis_version=version)).raise_for_status()
            worker = launch()
            for trace in traces:
                body = dict(request_id=str(uuid4()))
                if attempts:
                    body["followup"] = dict(task_id=attempts[0][1], intent="reanalyze_with_new_budget")
                task = submit(client, CHAPTER + "/analysis/tasks", body, trace)["task_id"]
                output = result(client, worker, task)
                self.assertEqual(output["status"], "failed")
                self.assertEqual(output["result"]["budget"]["operation"]["used"]["requests"], 1)
                attempts.append((trace, task, body["request_id"]))
            self.assertNotEqual(attempts[0][1], attempts[1][1])
            self.assertEqual([r["http"] for r in receipts], [429, 429])
        spans = received()
        for attempt in attempts:
            job = self.check_execution(spans, *attempt)
            self.assertEqual(job["attributes"]["operation.id"], attempt[1])
            self.assertNotIn("task.retry_of_id", job["attributes"])

    def test_answer(self):
        self.check_decision(extend=False)

    def test_confirm_extension(self):
        self.check_decision(extend=True)

    def check_decision(self, *, extend):
        first, follow, replay = [uuid4().hex for _ in range(3)]
        args = dict(excerpt="林渡", question="此处指谁？", dependency="participant")

        def call(key, name, data):
            function = dict(name=name, arguments=json.dumps(data))
            return [dict(type="function", id=key, function=function)], "tool_calls"

        rounds = [call("submit", "submit_events", dict(request="events", body=candidate(), final=False)),
                  call("ask", "ask_creator", args), ('{"done":true}', "stop")]
        options = dict(ENDPOINT)
        if extend:
            rounds = [call("ask", "load_source_method", {}), (json.dumps(candidate(), ensure_ascii=False), "stop")]
            options["tighten"] = '{"operation":{"requests":1}}'
        count = len(rounds) - 1
        with workload(iter(rounds), ENDPOINT, options, provider_handler=provider) as (client, _, receipts, launch):
            version = client.get(CHAPTER).json()["data"]["basis_version"]
            client.patch(CHAPTER, json=dict(raw_text=inputs().raw_text, expected_basis_version=version)).raise_for_status()
            path = CHAPTER + "/analysis/tasks"
            task = submit(client, path, dict(request_id=str(uuid4()), interactive=True), first)["task_id"]
            worker = launch()
            route = "/api/v1/film/tasks/" + task
            wait_for(worker, lambda: client.get(route + "/status").json()["data"]["stage"] in ("awaiting_source_answer", "finished"))
            status = client.get(route + "/result").json()["data"]
            self.assertIsNone(status.get("error_code"))
            pending = status["result"]["pending"]
            self.assertEqual(len(receipts), count)
            choice = dict(action="extend", amount=1) if extend else dict(action="answer", answer="林渡本人")
            decision = dict(task_id=task, question_id=pending["id"], **choice)
            body = dict(request_id=str(uuid4()), decision=decision)
            accepted = submit(client, path, body, follow)
            self.assertEqual(accepted["task_id"], task)
            self.assertEqual(submit(client, path, body, replay), accepted)
            self.assertEqual(result(client, worker, task)["status"], "succeeded")
            self.assertEqual(len(receipts), count + 1)
        spans = received()

        def segment(trace):
            return [s for s in spans if s["context"]["trace_id"] == trace]

        before, = [s for s in segment(first) if s["name"] == "task.execute"]
        api, = [s for s in segment(follow) if "http.route" in s["attributes"]]
        self.assertEqual(api["attributes"].get("task.id"), task)
        self.assertEqual(api["attributes"].get("request.id"), body["request_id"])
        self.assertLessEqual(before["end_time"], api["start_time"])
        after, = [s for s in segment(follow) if s["name"] == "task.execute"]
        self.assertEqual(after["parent_id"], api["context"]["span_id"])
        self.assertEqual(after["attributes"]["task.id"], task)
        self.assertIs(api["attributes"]["receipt.reused"], False)
        repeated, = [s for s in segment(replay) if "http.route" in s["attributes"]]
        self.assertIs(repeated["attributes"]["receipt.reused"], True)
        self.assertFalse(any(s["name"] == "task.execute" or s.get("span_kind") == "LLM" for s in segment(replay)))

    def test_resume_draft(self):
        trace = uuid4().hex
        body = dict(request_id=str(uuid4()), project_id="project", draft_id=str(uuid4()), raw_text="风停了。")
        reply = json.dumps(dict(classifications=[passage(body["raw_text"], "风停了")]))
        options = dict(ENDPOINT, tighten='{"operation":{"requests":1}}')
        with workload(iter([(reply, "stop")]), ENDPOINT, options, provider_handler=provider) as (
                client, _, requests, launch):
            task = submit(client, "/api/v1/studio/chapters/drafts/analysis/tasks", body, trace)["task_id"]
            self.assertEqual(launch(interrupt="return-1").wait(timeout=45), 81)
            self.assertEqual(len(requests), 1)
            output = result(client, launch(), task)
            self.assertEqual(output["status"], "succeeded")
            self.assertEqual(output["result"]["draft_id"], body["draft_id"])
            self.assertEqual(output["result"]["budget"]["operation"]["used"]["requests"], 1)
            self.assertEqual(len(requests), 1)
        self.check_execution(received(), trace, task, body["request_id"])

    def test_resume_budget(self):
        trace, replay = uuid4().hex, uuid4().hex
        body = dict(chapter_id="chapter", request_id=str(uuid4()), script_text=TEXT)
        with workload("success", ENDPOINT, ENDPOINT) as (client, database, requests, launch):
            task = submit(client, ROUTE, body, trace)["task_id"]
            # Force zero remaining calls after the first response in this disposable DB.
            with closing(sqlite3.connect(database)) as db, db:
                db.execute("UPDATE tasks SET input_snapshot=json_set(input_snapshot, '$.execution_policy.requests', 1) "
                           "WHERE id=?", (task,))
            self.assertEqual(launch(interrupt="simplification-received").wait(timeout=40), 81)
            self.assertEqual(len(requests), 1)
            self.assertEqual(submit(client, ROUTE, body, replay)["task_id"], task)
            output = result(client, launch(), task)
            self.assertEqual(output["result"], RESULT)
            self.assertEqual(output["usage"]["stages"]["script_simplify"]["requests"], 1)
            self.assertEqual(len(requests), 1)
        spans = received()
        job = self.check_execution(spans, trace, task, body["request_id"])
        self.assertFalse(any(s["context"]["trace_id"] in (trace, replay) and s["start_time"] >= job["start_time"]
                             and s.get("span_kind") == "LLM" for s in spans))

    def test_interleaved(self):
        traces = [uuid4().hex for _ in range(3)]
        bodies = [dict(request_id=str(uuid4()), script_text=text) for text in (TEXT, "故障样本。", "下一项。")]

        baseline, _ = self.run_interleaved(bodies, traces, None)
        actual, (first, second, last) = self.run_interleaved(bodies, traces, ENDPOINT)
        self.assertEqual(actual, baseline)
        spans = received()
        jobs = [self.check_execution(spans, trace, task, body["request_id"])
                for trace, task, body in zip(traces, (first, second), bodies)]
        self.assertLess(max(job["start_time"] for job in jobs), min(job["end_time"] for job in jobs))
        api, = [s for s in spans if s["attributes"].get("task.id") == last and "http.route" in s["attributes"]]
        self.assertIsNone(api.get("parent_id"))
        self.assertNotIn(api["context"]["trace_id"], traces)
        self.check_execution(spans, api["context"]["trace_id"], last, bodies[2]["request_id"])

    def run_interleaved(self, bodies, traces, endpoint):
        barrier = Barrier(2, timeout=10)

        def respond(payload):
            content = json.dumps(payload, ensure_ascii=False)
            if "下一项" in content:
                return "success"
            if not barrier.broken and len(requests) <= 2:
                barrier.wait()
            return "failure" if "故障样本" in content else "success"

        with workload(respond, endpoint, endpoint) as (client, _, requests, launch):
            first, second = [submit(client, ROUTE, body, trace)["task_id"]
                             for body, trace in zip(bodies[:2], traces)]
            self.assertEqual(submit(client, ROUTE, bodies[0], traces[2])["task_id"], first)
            worker = launch()
            self.assertEqual(result(client, worker, first)["result"], RESULT)
            self.assertEqual(result(client, worker, second)["error_code"], "provider_failed")
            last = submit(client, ROUTE, bodies[2], "invalid")["task_id"]
            self.assertEqual(result(client, worker, last)["result"], RESULT)
            self.assertEqual(len(requests), 3)
            self.assertFalse(barrier.broken)
            self.assertEqual(len({first, second, last}), 3)
            digests = sorted(sha256(json.dumps(req, sort_keys=True).encode()).digest() for req in requests)
            return digests, (first, second, last)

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
            self.assertEqual(failed["error_code"], "dispatch_unknown")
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
            self.assertIs(api.get("receipt.reused"), True)
            self.assertEqual(api.get("request.id"), request)
            self.assertFalse(any("task.id" in s["attributes"] and "http.route" not in s["attributes"]
                                 for s in rows))
        self.check_execution(spans, a, origin, body["request_id"])
        job = self.check_execution(spans, c, child, retry["request_id"])
        self.assertEqual(job["attributes"].get("task.retry_of_id"), origin)


if __name__ == "__main__":
    unittest.main()
