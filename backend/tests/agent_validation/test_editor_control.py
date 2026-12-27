"""精简的备用发送仍须匹配首笔操作。"""

from contextlib import closing
import sqlite3

from tests.simplification_baseline import TEXT, wait_for, workload


def test_fallback_requires_original_operation():
    with workload("invalid_structure") as (client, database, requests, launch):
        body = {"request_id": "fallback", "script_text": TEXT, "chapter_id": "chapter"}
        submit = "/api/v1/text/simplification/tasks"
        task_id = client.post(submit, json=body).raise_for_status().json()["data"]["task_id"]
        path = f"/api/v1/film/tasks/{task_id}"
        with closing(sqlite3.connect(database)) as db, db:
            db.execute("""CREATE TRIGGER mismatched_operation AFTER UPDATE OF execution_progress ON tasks
                          WHEN json_extract(NEW.execution_progress,'$.layers.task.settled.requests')=1
                          BEGIN UPDATE tasks SET execution_progress=json_set(NEW.execution_progress,
                            '$.requests.' || (SELECT key FROM json_each(NEW.execution_progress,'$.requests') LIMIT 1)
                            || '.operation', 'other') WHERE id=NEW.id; END""")
        worker = launch()
        wait_for(worker, lambda: client.get(path + "/status").json()["data"]["status"] in {"failed", "succeeded"})
        result = client.get(path + "/result").raise_for_status().json()["data"]
        assert len(requests) == 1
        assert result["status"] == "failed" and not result["result"]
        assert client.post(submit, json=body).json()["data"]["task_id"] == task_id
        assert client.get(path + "/result").json()["data"] == result
        assert len(requests) == 1
