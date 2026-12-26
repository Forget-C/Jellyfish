"""S02a 受控进程复验精简排队受理、取消及旧快照拒发。"""

import sqlite3

from tests.simplification_baseline import TEXT, wait_for, workload


def main():
    with workload("success") as (client, database, requests, launch):
        submit = "/api/v1/text/simplification/tasks"
        body = {"request_id": "lost", "script_text": TEXT}
        assert client.post(submit, json={**body, "script_text": "  "}).status_code == 422
        first = client.post(submit, json=body).raise_for_status().json()["data"]
        task = f"/api/v1/film/tasks/{first['task_id']}"
        replay = client.post(submit, json=body).raise_for_status().json()["data"]
        assert replay["task_id"] == first["task_id"] and replay["reused"]
        assert client.post(submit, json={**body, "script_text": "异稿"}).status_code == 409

        def status(path):
            response = client.get(path + "/status").raise_for_status()
            assert "execution_progress" not in response.text and "execution_policy" not in response.text
            return response.json()["data"]["status"]

        assert status(task) == "queued"
        assert client.post(task + "/cancel", json={}).raise_for_status().json()["data"]["status"] == "cancelled"
        old = client.post(submit, json={**body, "request_id": "legacy", "chapter_id": "chapter"}).raise_for_status().json()["data"]
        unowned = client.post(submit, json={**body, "request_id": "unowned"}).raise_for_status().json()["data"]
        # 仅在本次临时库模拟受理后丢失执行策略的旧记录。
        with sqlite3.connect(database) as db:
            db.execute("UPDATE tasks SET input_snapshot=json_remove(input_snapshot, '$.execution_policy') WHERE id=?",
                       (old["task_id"],))
            db.execute("UPDATE tasks SET target_id=NULL WHERE id=?", (unowned["task_id"],))
        worker = launch()
        missing = f"/api/v1/film/tasks/{unowned['task_id']}"
        wait_for(worker, lambda: status(missing) in {"failed", "succeeded"})
        assert status(missing) == "failed"
        old_task = f"/api/v1/film/tasks/{old['task_id']}"
        wait_for(worker, lambda: status(old_task) in {"failed", "succeeded"})
        print(first, replay, status(task), status(old_task), len(requests))
        assert status(task) == "cancelled" and status(old_task) == "failed"
        assert not requests
        retry = f"/api/v1/studio/chapters/chapter/simplification/tasks/{old['task_id']}/retry"
        assert client.post(retry, json={"request_id": "retry"}).status_code == 409


if __name__ == "__main__":
    main()
