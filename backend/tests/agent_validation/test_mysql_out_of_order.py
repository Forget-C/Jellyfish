"""M-05 两个正式章共享操作，后发的请求先断线，先发的任务仍能采用。"""
from hashlib import sha256
import json
import os
from threading import Event

import pymysql
import pytest

from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url
from tests.simplification_baseline import workload
from .controlled import CHAPTER, prepare_chapter
from .handover import candidate, inputs
from .test_admission import execute, submit
from .test_mysql_budget import measured
from .test_owner_correction import call


@pytest.mark.skipif(not os.getenv(TARGET_ENV), reason="requires fresh isolated MySQL")
def test_out_of_order():
    arrived, release = Event(), Event()

    def delay(_):
        arrived.set()
        assert release.wait(30)
        return call("submit_events", request="initial", body=candidate(), final=False)

    replies = iter([(delay, "tool_calls"), (None, "unknown"), ('{"done":true}', "stop")])
    with workload(replies, provider_handler=measured, mysql=True, shared_chapters=True) as (client, _, receipts, launch):
        def get(path):
            return client.get(path).raise_for_status().json()["data"]

        basis = inputs(True)
        note = dict(id="manual", policy_version=2, excerpt="", text="交接章",
                    source_version=sha256(basis.raw_text.encode()).hexdigest())
        prepare_chapter(client, get, basis, note, True)
        peer = "/api/v1/studio/chapters/other"
        client.post("/api/v1/studio/chapters", json=dict(
            id="other", project_id="project", index=2, title="后文", raw_text="")).raise_for_status()
        for patch in [dict(raw_text=basis.raw_text), dict(source_identities=[
                dict(row, source="manual", mentioned_only=False) for row in basis.identities])]:
            client.patch(peer, json=dict(patch, expected_basis_version=get(peer)["basis_version"])).raise_for_status()
        before = get(peer)
        first = submit(client)
        worker = launch()
        try:
            assert arrived.wait(30)
            request = dict(request_id="other")
            second = client.post(peer + "/analysis/tasks", json=request)
            failed = execute(client, worker, second)
            print(failed["task_id"], failed["status"], failed["error_code"], failed["error"], len(receipts))
            assert failed["status"] == "failed" and failed["error_code"] == "chapter_request_unknown"
            assert len(receipts) == 2 and "http" not in receipts[1]
        finally:
            release.set()
        result = execute(client, worker, first)
        goal = result["result"]["goal"]
        print(result["task_id"], result["status"], goal, len(receipts))
        assert result["status"] == "succeeded" and result["result"]["applied"]
        assert result["result"]["events"] == get(CHAPTER)["understanding"]["events"]
        assert not goal["complete"] and goal["reason"] == "verification_pending"
        key = failed["task_id"]
        assert set(goal["verify"]) == {key}
        pending = goal["verify"][key]
        assert pending["status"] == "unknown" and pending["call_id"] and pending["scope"] == ["other:0:46"]
        assert get(peer) == before
        assert client.post(peer + "/analysis/tasks", json=request).raise_for_status().json()["data"]["task_id"] == key
        assert get("/api/v1/film/tasks/" + key + "/result") == failed
        assert len(receipts) == 3 and [row.get("http") for row in receipts] == [200, None, 200]

        # 独立只读事务核对未决占用的调用归属与操作累计。
        url = isolated_mysql_url(os.environ[TARGET_ENV])
        with pymysql.connect(**url.translate_connect_args(username="user")) as db, db.cursor() as cursor:
            cursor.execute("SELECT execution_progress FROM tasks WHERE id=%s", (key,))
            calls = json.loads(cursor.fetchone()[0])["calls"]
            assert set(calls) == {pending["call_id"]}
            unknown = calls[pending["call_id"]]
            cursor.execute("SELECT execution_progress FROM tasks WHERE id=%s", (result["task_id"],))
            usage = json.loads(cursor.fetchone()[0])["chapter"]["operation_usage"]
        print(usage)
        assert usage["requests"] == 3 and usage["pending_requests"] == 1
        for resource, settled in (("input", 480), ("output", 150)):
            assert usage["pending_" + resource] == unknown[resource]
            assert usage[resource] == settled + unknown[resource]
