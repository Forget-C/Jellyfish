"""在一次性 MySQL 中由公开受理、重试及实际 Worker 核对操作累计。"""

import json
import os
from threading import Event

import pymysql

from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url
from tests.simplification_baseline import RESULT, TEXT, wait_for, workload
from .controlled import CHAPTER


def run():
    url = isolated_mysql_url(os.environ[TARGET_ENV])

    def state(identity):
        with pymysql.connect(**url.translate_connect_args(username="user")) as db, db.cursor() as cursor:
            cursor.execute("SELECT execution_progress FROM tasks WHERE id=%s", (identity,))
            return json.loads(cursor.fetchone()[0])

    arrived, release = Event(), Event()

    def respond(_payload):
        if len(requests) == 2:
            arrived.set()
            assert release.wait(30)
        return "success"

    with workload(respond, mysql=True) as (client, _, requests, launch):
        def submit(key, previous=None):
            if previous:
                path = f"{CHAPTER}/simplification/tasks/{previous}/retry"
                body = {}
            else:
                path = "/api/v1/text/simplification/tasks"
                body = dict(chapter_id="chapter", script_text=TEXT)
            return client.post(path, json=dict(body, request_id=key)).raise_for_status().json()["data"]["task_id"]

        def result(identity):
            path = f"/api/v1/film/tasks/{identity}/result"
            return client.get(path).raise_for_status().json()["data"]

        def finish(identity):
            wait_for(worker, lambda: result(identity)["status"] in ("succeeded", "failed"))
            row = result(identity)
            print(identity, row["status"], len(requests), flush=True)
            return row

        root = submit("original")
        worker = launch()
        frozen = finish(root)
        assert frozen["result"] == RESULT
        assert submit("original") == root
        child = submit("retry", root)
        try:
            assert arrived.wait(30)
            before = state(root)["layers"]["operation"]
            assert before["reserved"]["requests"] == before["settled"]["requests"] == 1
            # 另一事务在回执到达前收紧总额。当前回执必须以最新余额结算。
            with pymysql.connect(**url.translate_connect_args(username="user")) as db, db.cursor() as cursor:
                cursor.execute("""UPDATE tasks SET execution_progress=json_set(
                    execution_progress, '$.layers.operation.limits.requests', 2) WHERE id=%s""", (root,))
                db.commit()
        finally:
            release.set()
        assert finish(child)["result"] == RESULT
        assert submit("retry", root) == child
        assert result(root) == frozen and len(requests) == 2
        layers = state(root)["layers"]
        assert layers["operation"]["settled"]["requests"] == 2, layers
        assert layers["task"]["settled"]["requests"] == 1
        assert set(state(child)["layers"]) == {"task"}
        assert state(child)["layers"]["task"]["settled"]["requests"] == 1
        assert layers["operation"]["limits"]["requests"] == 2
        assert layers["operation"]["reserved"]["requests"] == 0
        blocked = submit("again", child)
        assert finish(blocked)["status"] == "failed" and len(requests) == 2
        assert state(root)["layers"] == layers
        independent = submit("independent")
        assert finish(independent)["result"] == RESULT and len(requests) == 3
        assert state(independent)["layers"]["operation"]["settled"]["requests"] == 1
        assert result(root) == frozen


def chapter():
    """首次工具查证后的失败，按同一范围重试，在原操作上核算。"""
    from .controlled import provider
    from .handover import inputs
    from .test_admission import execute
    from .test_owner_correction import call, feedback

    replies = iter([(call("search_source", query="工程师"), "tool_calls"), ("{}", "stop"), ("{}", "stop")])
    with workload(replies, provider_handler=provider, mysql=True) as (client, _, requests, launch):
        def read(path):
            return client.get(path).raise_for_status().json()["data"]

        def save(**fields):
            body = dict(fields, expected_basis_version=read(CHAPTER)["basis_version"])
            client.patch(CHAPTER, json=body).raise_for_status()

        save(raw_text=inputs().raw_text)
        save(source_identities=[dict(row, source="manual", mentioned_only=False) for row in inputs(True).identities])
        path = CHAPTER + "/analysis/tasks"
        accepted = client.post(path, json={"request_id": "first"})
        worker = launch()
        original = execute(client, worker, accepted)
        key = original["task_id"]
        print(key, original["status"], len(requests), flush=True)
        assert original["status"] == "failed" and len(requests) == 2
        assert feedback(requests[1]["request"], "search_source")["matches"]
        assert original["result"]["budget"]["operation"]["used"]["requests"] == 2
        retry = dict(request_id="retry", followup=dict(intent="retry", task_id=key))
        response = client.post(path, json=retry)
        assert response.is_success, response.text
        child = execute(client, worker, response)
        print(child["task_id"], child["status"], len(requests), child["result"]["budget"]["operation"], flush=True)
        assert len(requests) == 3
        assert child["result"]["budget"]["operation"]["used"]["requests"] == 3
        assert read(f"/api/v1/film/tasks/{key}/result") == original
        assert client.post(path, json=retry).json()["data"]["task_id"] == child["task_id"]


def test_sibling_retry_respects_unresolved_dispatch():
    """重试子任务送达未明时，从祖先重试同样无法消除风险。"""
    from .test_admission import execute

    with workload(lambda _: "success" if len(requests) == 1 else "truncated") as (client, _, requests, launch):
        body = dict(chapter_id="chapter", script_text=TEXT, request_id="original")
        first = client.post("/api/v1/text/simplification/tasks", json=body)
        worker = launch()
        original = execute(client, worker, first)
        assert original["result"] == RESULT
        path = f"{CHAPTER}/simplification/tasks/{original['task_id']}/retry"
        child = execute(client, worker, client.post(path, json={"request_id": "retry"}))
        assert child["status"] == "failed" and len(requests) == 2
        replay = client.post(path, json={"request_id": "retry"})
        assert replay.json()["data"]["task_id"] == child["task_id"]
        sibling = client.post(path, json={"request_id": "sibling"})
        assert sibling.status_code == 409 and "dispatch_pending" in sibling.text, sibling.text


if __name__ == "__main__":
    import sys
    if "chapter" in sys.argv:
        chapter()
    else:
        run()
