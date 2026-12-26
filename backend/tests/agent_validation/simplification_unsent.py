"""用真实模型声明与局部 HTTP 构建错误区分确证未发和外发未知。"""

from contextlib import closing
from hashlib import sha256
import json
import sqlite3
import sys

from tests.simplification_baseline import RESULT, TEXT, wait_for, workload


def run(mode):
    with workload("success") as (client, database, requests, launch):
        def read(path):
            return client.get(path).raise_for_status().json()["data"]

        chapter = "/api/v1/studio/chapters/chapter"
        before = read(chapter), read(chapter + "/history")
        body = {"request_id": mode, "script_text": TEXT, "chapter_id": "chapter"}
        submit = "/api/v1/text/simplification/tasks"
        with closing(sqlite3.connect(database)) as db, db:
            if mode == "build":
                db.execute("UPDATE models SET params=?", (json.dumps({"default_headers": {"X-Local": "非 ASCII"}}),))
            else:
                db.execute("""UPDATE models SET capability_profile='{"json_schema":false,"json_object":false}'""")
            if mode == "scope":
                params = {"extra_body": {"tools": [{"type": "web_search"}]}}
                db.execute("UPDATE models SET params=?", (json.dumps(params),))
        task_id = client.post(submit, json=body).raise_for_status().json()["data"]["task_id"]
        path = f"/api/v1/film/tasks/{task_id}"
        with closing(sqlite3.connect(database)) as db, db:
            db.execute("UPDATE tasks SET input_snapshot=json_set(input_snapshot, '$.execution_policy.requests', 1)")
            if mode == "cancel":
                db.execute("""CREATE TRIGGER cancel_on_release AFTER UPDATE OF execution_progress ON tasks
                              WHEN EXISTS (SELECT 1 FROM json_each(NEW.execution_progress, '$.calls')
                                           WHERE json_extract(value, '$.status')='unsent')
                              BEGIN UPDATE tasks SET cancel_requested_at=CURRENT_TIMESTAMP WHERE id=NEW.id; END""")
        worker = launch()
        wait_for(worker, lambda: read(path + "/status")["status"] in {"succeeded", "failed", "cancelled"})
        result = read(path + "/result")
        assert result == read(path + "/result")
        assert before == (read(chapter), read(chapter + "/history"))
        with closing(sqlite3.connect(database)) as db:
            state = json.loads(db.execute("SELECT execution_progress FROM tasks WHERE id=?", (task_id,)).fetchone()[0])
        statuses = [call["status"] for call in state["calls"].values()]
        print(mode, task_id, result["status"], result["error_code"], [list(r) for r in requests], statuses, flush=True)
        assert client.post(submit, json=body).json()["data"]["task_id"] == task_id
        for layer in state["layers"].values():
            assert not any(layer["reserved"].values())
            assert layer["settled"].get("requests", 0) == len(requests)
        first = next(iter(state["calls"].values()))
        assert not first["settled"] and not first["reserved"] and first["status"] == "unsent"
        if mode in ("scope", "cancel"):
            assert len(statuses) == 1 and not requests and result["usage"] is None
            assert result["status"] == ("failed" if mode == "scope" else "cancelled")
            return
        if mode == "build":
            assert statuses == ["unsent"] and not requests and result["usage"] is None
            assert result["error_code"] == "request_not_sent"
            return
        assert statuses == ["unsent", "success"]
        assert len(requests) == 1 and "response_format" not in requests[0] and result["result"] == RESULT
        assert result["usage"]["stages"]["script_simplify"]["requests"] == 1
        original, fallback = state["requests"].values()
        payload = json.dumps(requests[0], ensure_ascii=False, separators=(",", ":")).encode()
        assert original["digest"] != fallback["digest"] == sha256(payload).hexdigest()


if __name__ == "__main__":
    for case in sys.argv[1:] or ["scope", "cancel", "format", "build"]:
        run(case)
