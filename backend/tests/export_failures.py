"""Run explicitly against local Phoenix via python -m tests.export_failures."""

from hashlib import sha256
from functools import partial
from itertools import cycle
import json
import socket
import subprocess
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from tempfile import TemporaryFile
from threading import Thread
import time
import unittest
from uuid import uuid4

import httpx

from tests.agent_validation.controlled import provider
from tests.api_phoenix import HOST
from tests.continuity_phoenix import ROUTE, received, result, submit
from tests.simplification_baseline import TEXT, RESULT, USAGE, workload, wait_for, stop


STREAM = ([({"content": "阵"}, None), ({"content": "雨"}, "stop")], "chunks")


class Receiver(BaseHTTPRequestHandler):
    def do_POST(self):
        payload = self.rfile.read(int(self.headers["Content-Length"]))
        mode = self.server.mode
        self.server.seen.append(mode)
        if mode == "stop":
            return
        if mode == "slow":
            time.sleep(5)
            return
        if mode == "online":
            response = httpx.post(HOST + "/v1/traces", content=payload, trust_env=False,
                                  headers={"Content-Type": "application/x-protobuf"})
            self.send_response(response.status_code)
            self.end_headers()
            return
        self.send_response(400, "private-rejection-marker")
        self.end_headers()
        self.wfile.write(b"private-rejection-marker")


class Isolation(unittest.TestCase):
    def setUp(self):
        server = self.server = ThreadingHTTPServer(("127.0.0.1", 0), Receiver)
        self.addCleanup(server.server_close)
        server.mode = "reject"
        server.seen = []
        Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.shutdown)
        self.env = {"OTEL_EXPORTER_OTLP_TRACES_ENDPOINT": f"http://127.0.0.1:{server.server_port}/v1/traces",
                    "OTEL_BSP_SCHEDULE_DELAY": "100"}

    def pair(self, client, worker, requests):
        before = len(requests)
        traces = [uuid4().hex, uuid4().hex]
        bodies = [dict(request_id=str(uuid4()), script_text=tag + TEXT * 600)
                  for tag in ("成功", "拒绝")]
        results = []
        for body, trace in zip(bodies, traces):
            task = submit(client, ROUTE, body, trace)["task_id"]
            results.append(result(client, worker, task))
            self.assertEqual(results[-1]["task_id"], task)
        self.assertEqual(results[0]["result"], RESULT)
        self.assertEqual(results[1]["error_code"], "provider_failed")
        self.assertEqual(len(requests) - before, 2)
        for item in results:
            if usage := item["usage"]:
                for layer in (usage, usage["plan"], usage["stages"]["script_simplify"]):
                    layer.pop("elapsed_ms")
        evidence = [[r[k] for k in ("status", "result", "usage", "error", "error_code")] for r in results]
        inputs = [sha256(json.dumps(p["request"], sort_keys=True).encode()).hexdigest()
                  for p in requests[before:]]
        return (evidence, inputs), traces

    def check_received(self, worker, traces, turn):
        def complete():
            spans = received()
            calls = [s for s in spans if s["attributes"].get("turn.id") == turn and s["span_kind"] == "LLM"]
            if not calls:
                return False
            call, = calls
            self.assertEqual(call["attributes"]["stream.outcome"], "completed")
            self.assertNotIn(call["context"]["trace_id"], traces)
            for trace in traces:
                group = [s for s in spans if s["context"]["trace_id"] == trace]
                api = [s for s in group if "http.route" in s["attributes"]]
                jobs = [s for s in group if s["name"] == "task.execute"]
                models = [s for s in group if s["span_kind"] == "LLM"]
                if not (api and jobs and models):
                    return False
                self.assertEqual(len(api), 1)
                self.assertEqual(len(jobs), 1)
                self.assertEqual(len(models), 1)
                self.assertEqual(jobs[0]["parent_id"], api[0]["context"]["span_id"])
            return True

        wait_for(worker, complete)

    def trial(self, client, worker, requests):
        before = len(requests)
        session = client.post("/api/v1/studio/experiment-sessions", json={"lab_type": "text"})
        url = "/api/v1/studio/chat/sessions/text/" + session.raise_for_status().json()["data"]["id"]
        receipt = client.post(url + "/turns", json={"model_id": "model", "content": "天气"},
                              headers={"Idempotency-Key": uuid4().hex})
        self.assertEqual(receipt.status_code, 202)
        turn = receipt.json()["data"]["turn_id"]

        def completed():
            events = client.get(url + "/events", params={"follow": False}).raise_for_status()
            for line in events.text.splitlines():
                if line.startswith("data: "):
                    event = json.loads(line[6:])
                    if event["turn_id"] == turn and event["type"] in ("turn.completed", "turn.failed"):
                        self.assertEqual(event["type"], "turn.completed")
                        return True
            return False

        wait_for(worker, completed)
        history = client.get(url + "/snapshot").raise_for_status().json()["data"]["history"]
        self.assertEqual(history["messages"][-1]["content"], "阵雨")
        self.assertEqual(len(requests) - before, 1)
        payload = requests[-1]["request"]
        self.assertTrue(payload["stream"])
        self.assertIn("天气", str(payload["messages"][-1]))
        return turn, sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()

    def test_matrix(self):
        def respond():
            return cycle([(json.dumps(RESULT), "stop"), ("", 400), STREAM])

        def sample(mode, client, db, requests, worker):
            pid = json.loads((db.parent / "runtime/api.json").read_text())["pid"]
            start = time.monotonic()
            evidence, traces = self.pair(client, worker, requests)
            turn, digest = self.trial(client, worker, requests)
            elapsed = time.monotonic() - start
            rss = subprocess.check_output(["ps", "-o", "rss=", "-p", f"{pid},{worker.pid}"])
            print(mode, "sample_s", round(elapsed, 3), "RSS_KiB", sum(map(int, rss.split())), flush=True)
            if mode == "online":
                self.check_received(worker, traces, turn)
            return evidence, digest

        with socket.socket() as reserved:
            reserved.bind(("127.0.0.1", 0))
            offline = {"OTEL_EXPORTER_OTLP_TRACES_ENDPOINT":
                       f"http://127.0.0.1:{reserved.getsockname()[1]}/v1/traces"}
            for mode, env in [
                ("off", {}),
                ("disabled", dict(self.env, OTEL_SDK_DISABLED="TrUe")),
                ("invalid", {"OTEL_EXPORTER_OTLP_TRACES_ENDPOINT": "bad-private-marker"}),
                ("missing", self.env),
                ("unreachable", offline),
                ("online", self.env),
            ]:
                self.server.mode = mode
                self.server.seen.clear()
                with TemporaryFile() as log, workload(
                    respond(), env, env, provider_handler=partial(provider, usage=USAGE),
                    diagnostics=log, without_otel=mode == "missing",
                ) as (client, db, requests, launch):
                    worker = launch()
                    wait_for(worker, lambda: (db.parent / "runtime/worker.json").exists())
                    actual = sample(mode, client, db, requests, worker)
                    if mode == "off":
                        expected = actual
                    else:
                        self.assertEqual(expected, actual)
                    if mode == "online":
                        for fault in ("reject", "slow", "stop", "online"):
                            self.server.mode = fault
                            self.server.seen.clear()
                            self.assertEqual(expected, sample(fault, client, db, requests, worker))
                            wait_for(worker, lambda: fault in self.server.seen)
                    if mode in ("missing", "invalid"):
                        log.seek(0)
                        diagnostics = log.read()
                        self.assertIn(b"Optional API tracing unavailable", diagnostics)
                        self.assertIn(b"Optional Worker tracing unavailable", diagnostics)
                        self.assertNotIn(b"bad-private-marker", diagnostics)
                    end = time.monotonic()
                if mode != "online":
                    self.assertFalse(self.server.seen)
                print(self.server.mode, "teardown_s", round(time.monotonic() - end, 3), flush=True)

    def test_reload(self):
        self.server.mode = "slow"
        small = dict(self.env, OTEL_BSP_MAX_QUEUE_SIZE="4", OTEL_BSP_MAX_EXPORT_BATCH_SIZE="4")
        replies = cycle([(json.dumps(RESULT), "stop"), STREAM])
        with workload(replies, small, self.env, reload_api=True,
                      provider_handler=partial(provider, usage=USAGE)) as (client, db, requests, launch):
            def pid():
                return json.loads((db.parent / "runtime/api.json").read_text())["pid"]

            initial = pid()
            worker = launch()
            for index in range(2):
                trace = uuid4().hex
                body = dict(request_id=str(uuid4()), script_text=TEXT)
                task = submit(client, ROUTE, body, trace)["task_id"]
                self.assertEqual(result(client, worker, task)["result"], RESULT)
                turn, digest = self.trial(client, worker, requests)
                if index:
                    self.assertEqual(digest, initial_digest)
                    self.check_received(worker, [trace], turn)
                    break
                initial_digest = digest
                wait_for(worker, lambda: "slow" in self.server.seen)
                start = time.monotonic()
                for _ in range(16):
                    self.assertEqual(submit(client, ROUTE, body, uuid4().hex)["task_id"], task)
                print("replays_s", round(time.monotonic() - start, 3))
                start = time.monotonic()
                (db.parent / "trigger.py").write_text("# reload")
                wait_for(worker, lambda: pid() != initial and client.get("/health").is_success)
                stop(worker)
                print("reload_and_stop_s", round(time.monotonic() - start, 3))
                self.server.mode = "online"
                worker = launch()
            self.assertEqual(len(requests), 4)

    def test_rejection(self):
        with TemporaryFile() as log:
            with workload("success", self.env, self.env, diagnostics=log) as (client, _, requests, launch):
                body = dict(request_id=str(uuid4()), script_text=TEXT)
                task = submit(client, ROUTE, body, uuid4().hex)["task_id"]
                self.assertEqual(result(client, launch(), task)["result"], RESULT)
                self.assertEqual(len(requests), 1)
            self.assertIn("reject", self.server.seen)
            log.seek(0)
            diagnostics = log.read()
            self.assertNotIn(b"private-rejection-marker", diagnostics)
            self.assertIn(b"Local trace export diagnostic", diagnostics)


if __name__ == "__main__":
    unittest.main()
