"""精简收到完整响应后强停实际 Worker，原提交在零余额下恢复。"""

from contextlib import closing
import json
import sqlite3

from tests.simplification_baseline import RESULT, TEXT, wait_for, workload


FAULTS = {
    "missing": "execution_progress=NULL",
    "version": "execution_progress=json_set(execution_progress, '$.format_version', 99)",
    "ledger": "execution_progress=json_remove(execution_progress, '$.layers')",
    "reference": "execution_progress=json_set(execution_progress, '$.received.call_id', 'broken')",
    "basis": "input_snapshot=json_set(input_snapshot, '$.agent_input.script_text', '不同依据')",
    "display": "progress=100, execution_progress=json_remove(execution_progress, '$.received')",
    "unsaved": "progress=100",
}


def run(mode="received", *, endpoint=None):
    with workload("success", api_env=endpoint, worker_env=endpoint) as (client, database, requests, launch):
        submit = "/api/v1/text/simplification/tasks"
        body = {"request_id": "recover", "script_text": TEXT, "chapter_id": "chapter"}

        def read(path):
            return client.get(path).raise_for_status().json()["data"]

        chapter = "/api/v1/studio/chapters/chapter"
        before = read(chapter), read(chapter + "/history")
        identity = client.post(submit, json=body).raise_for_status().json()["data"]["task_id"]
        task = f"/api/v1/film/tasks/{identity}"
        with closing(sqlite3.connect(database)) as db, db:
            db.execute("UPDATE tasks SET input_snapshot=json_set(input_snapshot, '$.execution_policy.requests', 1)")
        point = "adopted" if mode == "terminal" else "simplification-received"
        if mode in {"reserved", "unsaved", "validated", "graceful"}:
            point = f"simplification-{mode}"
        assert launch(interrupt=point).wait(timeout=40) == {"terminal": 82, "graceful": 0}.get(mode, 81)
        if mode == "graceful":
            assert read(task + "/status")["status"] == "queued"

        def state():
            with closing(sqlite3.connect(database)) as db:
                return json.loads(db.execute("SELECT execution_progress FROM tasks").fetchone()[0])

        def owner():
            with closing(sqlite3.connect(database)) as db:
                return db.execute("SELECT worker_instance_id FROM tasks WHERE id=?", (identity,)).fetchone()[0]

        previous = owner()
        received = state()
        if mode == "reserved":
            assert not requests
            call, = received["calls"].values()
            assert call["status"] == "reserved"
        if mode == "validated":
            assert next(iter(received["requests"].values()))["validation"]
        if mode in FAULTS:
            with closing(sqlite3.connect(database)) as db, db:
                db.execute("UPDATE tasks SET " + FAULTS[mode])
        if mode == "terminal":
            assert client.post(submit, json=body).json()["data"]["task_id"] == identity
            assert read(task + "/result")["result"] == RESULT
        worker = launch()
        if mode == "terminal":
            runtime = launch.root / "runtime" / "worker.json"
            wait_for(worker, lambda: json.loads(runtime.read_text())["pid"] == worker.pid)
            worker.terminate()
            assert worker.wait(timeout=15) == 0
        else:
            wait_for(worker, lambda: read(task + "/status")["status"] in {"succeeded", "failed"})
            if mode in {"received", "reserved", "unsaved"}:
                assert previous and owner() and owner() != previous
        result = read(task + "/result")
        if mode == "reserved":
            assert result["error_code"] == "dispatch_unknown" and not requests, result
            assert state()["layers"] == received["layers"]
            assert client.post(submit, json=body).json()["data"]["task_id"] == identity
            assert read(task + "/result") == result and not requests
            print(mode, identity, result["error_code"], len(requests))
            return identity, next(iter(received["calls"]))
        if mode in FAULTS:
            expected = {"basis": "task_basis_changed", "unsaved": "dispatch_unknown"}.get(
                mode, "execution_progress_invalid")
            assert result["status"] == "failed" and result["error_code"] == expected, result
            assert not result["result"] and len(requests) == 1
            assert read(task + "/result") == result
            assert (read(chapter), read(chapter + "/history")) == before
            print(mode, identity, result["error_code"], len(requests))
            if mode == "unsaved":
                assert state()["layers"] == received["layers"]
                return identity, next(iter(received["calls"]))
            return None
        assert result["status"] == "succeeded" and result["result"] == RESULT, result
        assert result["usage"]["stages"]["script_simplify"]["requests"] == 1
        final = state()
        assert received["calls"] == final["calls"] and received["layers"] == final["layers"]
        assert client.post(submit, json=body).json()["data"]["task_id"] == identity
        assert read(task + "/result") == result and len(requests) == 1 and state() == final
        assert (read(chapter), read(chapter + "/history")) == before
        print(mode, identity, result["status"], len(requests))
        return identity, next(iter(received["calls"]))


if __name__ == "__main__":
    for case in (*FAULTS, "reserved", "received", "validated", "graceful", "terminal"):
        run(case)
