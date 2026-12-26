"""S02a 真实进程核对精简外发、预占与任务回执。"""

from contextlib import closing
from hashlib import sha256
import json
import sqlite3

from tests.simplification_baseline import RESULT, TEXT, wait_for, workload


def run(mode="default", *, receipt="success", verify=None, failure=None, paired=None, output_cap=None):
    arrivals = []

    def progress():
        with closing(sqlite3.connect(database, timeout=1)) as db:
            db.execute("BEGIN IMMEDIATE")
            return json.loads(db.execute("SELECT execution_progress FROM tasks WHERE id=?", (task_id,)).fetchone()[0])

    def respond(_):
        arrivals.append(progress())
        return "success" if (failure or paired) and len(arrivals) > 1 else receipt

    with workload(respond) as (client, database, requests, launch):
        def read(path):
            return client.get(path).raise_for_status().json()["data"]

        def source():
            chapter = "/api/v1/studio/chapters/chapter"
            return read(chapter), read(chapter + "/history")

        with closing(sqlite3.connect(database)) as db, db:
            db.execute("UPDATE chapters SET raw_text=? WHERE id='chapter'", (TEXT,))
        if output_cap is not None:
            client.patch("/api/v1/llm/models/model", json={
                "capability_profile": {"max_output_tokens": output_cap}
            }).raise_for_status()
        before = source()
        assert before[0]["raw_text"] == TEXT
        submit = "/api/v1/text/simplification/tasks"
        body = {"request_id": "normal", "script_text": TEXT, "chapter_id": "chapter"}
        def writes():
            with database.open("rb") as stream:
                stream.seek(24)
                return int.from_bytes(stream.read(4), "big")

        initial = writes()
        task_id = client.post(submit, json=body).raise_for_status().json()["data"]["task_id"]
        assert client.post(submit, json=body).json()["data"]["task_id"] == task_id
        assert client.post(submit, json={**body, "script_text": "异稿"}).status_code == 409
        task = f"/api/v1/film/tasks/{task_id}"
        with closing(sqlite3.connect(database)) as db, db:
            if mode in {"cancel_retry", "revoke_retry"}:
                change = ("UPDATE tasks SET cancel_requested_at=CURRENT_TIMESTAMP WHERE id=NEW.id"
                          if mode == "cancel_retry" else "UPDATE providers SET status='disabled'")
                db.execute(f"""CREATE TRIGGER interrupt_retry AFTER UPDATE OF execution_progress ON tasks
                               WHEN json_extract(NEW.execution_progress,'$.layers.task.settled.requests')=1
                               BEGIN {change}; END""")
            if mode == "save_failure":
                db.execute("""CREATE TRIGGER reject_success BEFORE UPDATE OF execution_progress ON tasks
                              WHEN EXISTS (SELECT 1 FROM json_each(NEW.execution_progress, '$.calls')
                                           WHERE json_extract(value, '$.status')='success')
                              BEGIN SELECT RAISE(ABORT, 'synthetic save failure'); END""")
            if mode == "last":
                db.execute("UPDATE tasks SET input_snapshot=json_set(input_snapshot, '$.execution_policy.requests', 1)")
            if mode == "rollback":
                db.execute("""CREATE TRIGGER reject_reservation BEFORE UPDATE OF execution_progress ON tasks
                              WHEN json_extract(NEW.execution_progress,'$.calls') IS NOT NULL
                              BEGIN SELECT RAISE(ABORT, 'synthetic reservation failure'); END""")
        worker = launch()
        wait_for(worker, lambda: read(task + "/status")["status"] in {"succeeded", "failed", "cancelled"})
        result = read(task + "/result")
        assert read(task + "/result") == result
        assert source() == before
        final = progress()
        print(mode, task_id, result["status"], result["error"], len(requests), final)
        if mode == "rollback":
            assert not requests and final == {"format_version": 1}
            assert result["status"] == "failed" and result["usage"] is None
            return
        if mode == "last":
            assert final["layers"]["task"]["limits"]["requests"] == 1

        if paired:
            paired(requests, arrivals, final, result)
            return
        assert len(requests) == len(arrivals) == 1
        assert TEXT in json.dumps(requests[0], ensure_ascii=False)
        call, = arrivals[0]["calls"].values()
        identity = call["ref"]["call_id"]
        payload = json.dumps(requests[0], ensure_ascii=False, separators=(",", ":")).encode()
        assert final["requests"][identity]["digest"] == sha256(payload).hexdigest()
        assert final["requests"][identity]["operation"] == task_id
        assert call["status"] == "reserved"
        assert call["reserved"]["requests"] == 1 and call["reserved"]["input"] > len(TEXT.encode())
        assert call["reserved"]["output"] == requests[0]["max_tokens"]
        if output_cap is not None:
            assert requests[0]["max_tokens"] == output_cap
        if mode == "default":
            with closing(sqlite3.connect(database)) as db:
                events = db.execute("SELECT COUNT(*) FROM task_events").fetchone()[0]
                size = db.execute("SELECT length(CAST(execution_progress AS BLOB)) FROM tasks WHERE id=?",
                                  (task_id,)).fetchone()[0]
            print("cost", task_id, dict(request_bytes=len(payload), writes=writes() - initial,
                                        events=events, progress_bytes=size))
        if failure:
            assert client.post(submit, json=body).json()["data"]["task_id"] == task_id
            assert read(task + "/result") == result and len(requests) == 1
            failure(final, result, call)
            if mode in {"disconnect", "partial", "save_failure"}:
                retry = f"/api/v1/studio/chapters/chapter/simplification/tasks/{task_id}/retry"
                reply = client.post(retry, json={"request_id": "related-retry"})
                assert reply.status_code == 409 and "dispatch_pending" in reply.text, reply.text
                assert read(task + "/result") == result and len(requests) == 1
            return
        assert result["status"] == "succeeded" and result["result"] == RESULT
        with closing(sqlite3.connect(database)) as db:
            old = db.execute("SELECT storyboard_interaction FROM tasks WHERE id=?", (task_id,)).fetchone()[0]
        assert 'receipt' not in (json.loads(old or 'null') or {})
        assert final['receipt']['stages'] == result['usage']['stages']
        settled, = final["calls"].values()
        assert settled["ref"] == call["ref"] and settled["status"] == "success"
        assert final["outcome"] == "goal_met"
        if verify:
            verify(final, result["usage"]["stages"]["script_simplify"], payload)
            return
        assert settled["settled"] == {"requests": 1, "input": 120, "output": 30}
        stage = result["usage"]["stages"]["script_simplify"]
        assert (stage["requests"], stage["input_tokens"], stage["output_tokens"]) == (1, 120, 30)
        for name in ("task", "operation"):
            assert final["layers"][name]["settled"] == settled["settled"]
            assert not any(final["layers"][name]["reserved"].values())
            assert arrivals[0]["layers"][name]["reserved"] == call["reserved"]


if __name__ == "__main__":
    run("rollback")
    run("last")
    run()
