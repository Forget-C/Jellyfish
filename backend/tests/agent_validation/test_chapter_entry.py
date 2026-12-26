"""正式章无实验参数，经回环提供方核对受限查证。"""

from contextlib import closing
from functools import partial
from hashlib import sha256
import json
import sqlite3

import pytest

from app.schemas.task import StageUsage
from tests.simplification_baseline import workload, wait_for
from .controlled import CHAPTER, analyze, provider
from .handover import candidate, inputs
from .test_owner_correction import call, feedback


@pytest.mark.parametrize("usage", [{"prompt_tokens": 7000}, {"completion_tokens": 0}])
def test_source_partial_usage_preserves_missing_and_real_zero(usage):
    with analyze(inputs(True), candidate(), merge_owner=True, verify_scope=True, usage=usage) as run:
        assert run.result["status"] == "succeeded"
        report = run.result["result"]["budget"]
        stage, = report["stages"].values()
        assert stage["input_tokens"] == usage.get("prompt_tokens")
        assert stage["output_tokens"] == usage.get("completion_tokens")
        for scope in ("task", "operation"):
            used = report[scope]["used"]
            if "prompt_tokens" in usage:
                assert used["input"] == 7000 and used["output"] == stage["estimated_output"] > 0
            else:
                assert used["input"] == stage["estimated_input"] > 0 and used["output"] == 0


def test_source_responses_api_delivers_search_feedback():
    search = call("search_source", query="工程师")
    replies = iter([(search, "tool_calls"), (json.dumps(candidate(), ensure_ascii=False), "stop")])
    with workload(replies, provider_handler=partial(provider, usage=None)) as (client, database, calls, launch):
        def read(path):
            return client.get(path).raise_for_status().json()["data"]

        with closing(sqlite3.connect(database)) as db, db:
            db.execute("UPDATE models SET params=?", (json.dumps({"use_responses_api": True}),))
        for change in [dict(raw_text=inputs().raw_text),
                       dict(source_identities=[dict(row, source="manual", mentioned_only=False)
                                               for row in inputs(True).identities])]:
            client.patch(CHAPTER, json=dict(change, expected_basis_version=read(CHAPTER)["basis_version"])).raise_for_status()
        accepted = client.post(CHAPTER + "/analysis/tasks", json={"request_id": "responses"})
        task = "/api/v1/film/tasks/" + accepted.raise_for_status().json()["data"]["task_id"]
        worker = launch()
        wait_for(worker, lambda: read(task + "/status")["status"] in {"succeeded", "failed"})
        result = read(task + "/result")
        assert result["status"] == "succeeded", result
        first, second = [item["request"] for item in calls]
        assert "input" in first and "messages" not in first
        feedback_item = second["input"][-1]
        assert feedback_item["type"] == "function_call_output" and feedback_item["call_id"] == search[0]["id"]
        assert json.loads(feedback_item["output"])["matches"]
        report = result["result"]["budget"]
        assert report["delivery"][0]["received"] == 2
        assert report["operation"]["used"]["requests"] == 2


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
                saved, interaction = db.execute(
                    "SELECT execution_progress, storyboard_interaction FROM tasks WHERE id=?", (task_id,),
                ).fetchone()
                state = json.loads(saved)
            assert 'receipt' not in json.loads(interaction)
            assert StageUsage.model_validate(state['receipt']['plan']).model_dump() == result['usage']['plan']
            assert result['usage']['plan']['requests'] == 1
            record, = state["calls"].values()
            payload = json.dumps(request, ensure_ascii=False, separators=(",", ":")).encode()
            assert record["digest"] == sha256(payload).hexdigest()
            assert record["input"] == len(payload) and record["status"] == "received"
            assert record["settled"] == {"requests": 1, "input": 120, "output": 30}
            return
        assert not requests and result["status"] == "failed"
        assert ("策略" if case == "policy" else "依据") in str(result), result
