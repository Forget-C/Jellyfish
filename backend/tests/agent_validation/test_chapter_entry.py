"""正式章无实验参数，经回环提供方核对受限查证。"""

from contextlib import closing
from hashlib import sha256
import json
import sqlite3

import pytest

from tests.simplification_baseline import workload, wait_for
from .controlled import CHAPTER, analyze
from .handover import candidate, inputs
from .test_owner_correction import call, feedback


def test_default_chapter_search():
    search = call("search_source", query="工程师")

    def read_search(request):
        matches = feedback(request, "search_source").get("matches", [])
        if [m["start"] for m in matches] != [0, 11, 42]:
            return "{}"
        return json.dumps(candidate(), ensure_ascii=False)

    with analyze(inputs(True), candidate(), merge_owner=True, verify_scope=True, rounds=[(search, "tool_calls")],
                 final_reply=read_search) as run:
        first, second = run.requests
        assert first["model"] == "gpt-4o"
        assert {t["function"]["name"] for t in first["tools"]} == {
            "load_source_method", "search_source", "submit_events", "edit_event", "event_progress",
        }
        assert run.payload["identities"][0]["aliases"] == ["工程师"]
        assert "逐项核对事件前后状态" in run.first_system
        assert "模型请求 1/3" in second["messages"][0]["content"]
        assert [m["start"] for m in feedback(second, "search_source")["matches"]] == [0, 11, 42]
        assert run.result["status"] == "succeeded"
        report = run.result["result"]["budget"]
        for scope in ("task", "operation"):
            used = report[scope]["used"]
            assert (used["requests"], used["tools"]) == (2, 1)
            assert used["input"] == sum(len(json.dumps(body, ensure_ascii=False, separators=(",", ":")).encode())
                                        for body in run.requests)


@pytest.mark.parametrize("case", ["policy", "tools", "changed", "receipt"])
def test_chapter_dispatch(case):
    with workload("success") as (client, database, requests, launch):
        def read(path):
            return client.get(path).raise_for_status().json()["data"]

        client.patch(CHAPTER, json=dict(raw_text=inputs().raw_text,
                                       expected_basis_version=read(CHAPTER)["basis_version"])).raise_for_status()
        identities = [dict(row, source="manual", mentioned_only=False) for row in inputs(True).identities]
        client.patch(CHAPTER, json=dict(source_identities=identities,
                                       expected_basis_version=read(CHAPTER)["basis_version"])).raise_for_status()
        if case == "tools":
            with closing(sqlite3.connect(database)) as db, db:
                db.execute("""UPDATE models SET capability_profile='{"tool_results":false}'""")
            response = client.post(CHAPTER + "/analysis/tasks", json={"request_id": case})
            assert response.status_code == 400 and "工具" in response.text and not requests
            return
        accepted = client.post(CHAPTER + "/analysis/tasks", json={"request_id": case})
        task_id = accepted.raise_for_status().json()["data"]["task_id"]
        if case == "policy":
            with closing(sqlite3.connect(database)) as db, db:
                db.execute("UPDATE tasks SET input_snapshot=json_remove(input_snapshot, '$.source_limits') WHERE id=?",
                           (task_id,))
        if case == "changed":
            client.patch(CHAPTER, json=dict(raw_text="已改稿。",
                                           expected_basis_version=read(CHAPTER)["basis_version"])).raise_for_status()
        task = "/api/v1/film/tasks/" + task_id
        worker = launch()
        wait_for(worker, lambda: read(task + "/status")["status"] in {"succeeded", "failed"})
        result = read(task + "/result")
        print(case, task_id, result["status"], result["error_code"], len(requests))
        if case == "receipt":
            request, = requests
            with closing(sqlite3.connect(database)) as db:
                state = json.loads(db.execute("SELECT execution_progress FROM tasks WHERE id=?", (task_id,)).fetchone()[0])
            record, = state["calls"].values()
            payload = json.dumps(request, ensure_ascii=False, separators=(",", ":")).encode()
            assert record["digest"] == sha256(payload).hexdigest()
            assert record["input"] == len(payload) and record["status"] == "received"
            assert record["settled"] == {"requests": 1, "input": 120, "output": 30}
            return
        assert not requests and result["status"] == "failed"
        assert ("策略" if case == "policy" else "依据") in str(result), result
