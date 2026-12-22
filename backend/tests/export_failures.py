"""Run explicitly against local Phoenix via python -m tests.export_failures."""

from hashlib import sha256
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

from tests.api_phoenix import HOST
from tests.continuity_phoenix import ROUTE, received, result, submit
from tests.simplification_baseline import TEXT, RESULT, workload, wait_for, stop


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
        tasks = [submit(client, ROUTE, body, trace)["task_id"] for body, trace in zip(bodies, traces)]
        results = [result(client, worker, task) for task in tasks]
        self.assertEqual(results[0]["result"], RESULT)
        self.assertEqual(results[1]["error_code"], "submission_failed")
        self.assertEqual(len(requests) - before, 3)
        evidence = [[r[k] for k in ("status", "result", "usage", "error", "error_code")] for r in results]
        inputs = sorted(sha256(json.dumps(p, sort_keys=True).encode()).hexdigest() for p in requests[before:])
        return (evidence, inputs), traces

    def check_received(self, worker, traces):
        def counts():
            spans = received()
            return [sum(s["context"]["trace_id"] == trace and key in s["attributes"]
                        and ("http.route" in s["attributes"]) == (key == "http.route")
                        for s in spans) for trace in traces for key in ("http.route", "task.id")]
        wait_for(worker, lambda: counts() == [1, 1] * len(traces))

    def test_matrix(self):
        def respond(payload):
            return "failure" if "拒绝" + TEXT in json.dumps(payload, ensure_ascii=False) else "success"

        def sample(mode, client, db, requests, worker):
            pid = json.loads((db.parent / "runtime/api.json").read_text())["pid"]
            start = time.monotonic()
            evidence, traces = self.pair(client, worker, requests)
            elapsed = time.monotonic() - start
            rss = subprocess.check_output(["ps", "-o", "rss=", "-p", f"{pid},{worker.pid}"])
            print(mode, "pair_s", round(elapsed, 3), "RSS_KiB", sum(map(int, rss.split())), flush=True)
            if mode == "online":
                self.check_received(worker, traces)
            return evidence

        with socket.socket() as reserved:
            reserved.bind(("127.0.0.1", 0))
            offline = {"OTEL_EXPORTER_OTLP_TRACES_ENDPOINT":
                       f"http://127.0.0.1:{reserved.getsockname()[1]}/v1/traces"}
            for mode, env in [("off", {}), ("unreachable", offline), ("online", self.env)]:
                self.server.mode = mode
                with workload(respond, env, env) as (client, db, requests, launch):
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
                    end = time.monotonic()
                print(self.server.mode, "teardown_s", round(time.monotonic() - end, 3), flush=True)

    def test_reload(self):
        self.server.mode = "slow"
        small = dict(self.env, OTEL_BSP_MAX_QUEUE_SIZE="4", OTEL_BSP_MAX_EXPORT_BATCH_SIZE="4")
        with workload("success", small, self.env, reload_api=True) as (client, db, requests, launch):
            def pid():
                return json.loads((db.parent / "runtime/api.json").read_text())["pid"]

            initial = pid()
            worker = launch()
            for index in range(2):
                trace = uuid4().hex
                body = dict(request_id=str(uuid4()), script_text=TEXT)
                task = submit(client, ROUTE, body, trace)["task_id"]
                self.assertEqual(result(client, worker, task)["result"], RESULT)
                if index:
                    self.check_received(worker, [trace])
                    break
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
            self.assertEqual(len(requests), 2)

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
