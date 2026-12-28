"""合成旧环境只进入隔离 API 和 Worker，按公开回执及回环实收核对策略。"""
from contextlib import closing
import json
import sqlite3

import pytest

from tests.simplification_baseline import workload
from .controlled import CHAPTER, provider
from .handover import candidate, inputs
from .test_admission import execute


@pytest.mark.parametrize("legacy", [
    {},
    None,
    {"JELLYFISH_SOURCE_AGENT": "1", "JELLYFISH_SOURCE_LIMITS": '{"task":{"requests":1}}',
     "SOURCE_VARIANT": "enhanced"},
    {"JELLYFISH_SOURCE_AGENT": "0", "JELLYFISH_SOURCE_LIMITS": '{"operation":{"requests":999}}',
     "SOURCE_VARIANT": "legacy"},
])
def test_formal_policy(legacy):
    replies = iter([(json.dumps(candidate(), ensure_ascii=False), "stop")])
    tighter = {"tighten": '{"task":{"requests":2},"operation":{"requests":4}}'} if legacy is None else {}
    with workload(replies, legacy_env=legacy, worker_env=tighter, provider_handler=provider) as (client, _, calls, launch):
        version = client.get(CHAPTER).raise_for_status().json()["data"]["basis_version"]
        client.patch(CHAPTER, json=dict(raw_text=inputs().raw_text, expected_basis_version=version)).raise_for_status()
        endpoint = CHAPTER + "/analysis/tasks"
        body = dict(request_id="same")
        for field in ("source_agent", "source_variant", "SOURCE_VARIANT", "variant", "candidate_requests"):
            assert client.post(endpoint, json=dict(body, **{field: "legacy"})).status_code == 422
        accepted = client.post(endpoint, json=body)
        result = execute(client, launch(), accepted)
        assert result["status"] == "succeeded", result
        report = result["result"]["budget"]
        assert report["task"]["limits"]["requests"] == (2 if tighter else 3)
        assert report["operation"]["limits"]["requests"] == (4 if tighter else 144)
        assert report["operation"]["used"]["requests"] == len(calls) == 1
        assert {item["function"]["name"] for item in calls[0]["request"]["tools"]} == {
            "load_source_method", "search_source", "submit_events", "edit_event", "event_progress",
        }


def test_reject_unrelated_environment():
    with pytest.raises(ValueError, match="指定变量"):
        with workload("success", legacy_env={"DATABASE_URL": "invalid"}):
            pytest.fail("不得启动")


@pytest.mark.parametrize("recover", [False, True])
def test_legacy_snapshot_without_policy(recover):
    with workload("success") as (client, database, calls, launch):
        version = client.get(CHAPTER).raise_for_status().json()["data"]["basis_version"]
        client.patch(CHAPTER, json=dict(raw_text=inputs().raw_text, expected_basis_version=version)).raise_for_status()
        endpoint = CHAPTER + "/analysis/tasks"
        accepted = client.post(endpoint, json=dict(request_id="legacy"))
        task = accepted.raise_for_status().json()["data"]["task_id"]
        if recover:
            assert launch(interrupt="call-1").wait(timeout=45) == 81
        with closing(sqlite3.connect(database)) as db, db:
            db.execute("""UPDATE tasks SET input_snapshot=json_set(json_remove(input_snapshot, '$.source_limits'),
                          '$.source_agent', json('true'), '$.source_variant', 'legacy') WHERE id=?""", (task,))
        result = execute(client, launch(), accepted)
        print(task, result["status"], result["error_code"], len(calls))
        assert result["status"] == "failed" and not calls
        action = dict(task_id=task, intent="retry")
        for key in ("source_agent", "source_variant", "candidate_requests"):
            body = dict(request_id="retry", followup=dict(action, **{key: 8}))
            assert client.post(endpoint, json=body).status_code == 422
        retry = client.post(endpoint, json=dict(request_id="retry", followup=action))
        assert retry.status_code == 409, retry.text
        assert not calls
