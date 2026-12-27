"""实际章节 Worker 断点接管，核对公开结果、外发与持久化归属。"""
from contextlib import closing
import json
import sqlite3

import pytest

from tests.simplification_baseline import wait_for, workload
from .controlled import CHAPTER, provider
from .handover import passage
from .test_admission import execute
from .test_batches import call, feedback


@pytest.mark.parametrize("point,count", [("fork", 1), ("cancel", 0), ("source-unsent", 0), ("return-1", 1), ("call-2", 1), ("return-2", 2)])
def test_first_resume(point, count):
    text = "雨停了。"
    answer = dict(classifications=[passage(text, "雨停了")])
    replies = iter([(call("search_source", "find", query="雨停"), "tool_calls"), (json.dumps(answer), "stop")])
    with workload(replies, provider_handler=provider) as (client, database, calls, launch):
        def read(path):
            return client.get(path).raise_for_status().json()["data"]

        def progress():
            with closing(sqlite3.connect(database)) as db:
                raw, old = db.execute("SELECT execution_progress, storyboard_interaction FROM tasks WHERE id=?",
                                      (task_id,)).fetchone()
            assert not old
            return json.loads(raw)

        client.patch(CHAPTER, json=dict(raw_text=text, expected_basis_version=read(CHAPTER)["basis_version"])).raise_for_status()
        before = read(CHAPTER)
        body = dict(request_id="resume", basis_version=before["basis_version"])
        path = CHAPTER + "/analysis/tasks"
        accepted = client.post(path, json=body).raise_for_status()
        task_id = accepted.json()["data"]["task_id"]
        interrupt = {"cancel": "source-unsent", "fork": "return-1"}.get(point, point)
        assert launch(interrupt=interrupt).wait(timeout=45) == 81
        checkpoint = progress()
        assert len(calls) == count and read(CHAPTER) == before
        task = "/api/v1/film/tasks/" + task_id
        stopped = read(task + "/status")
        replay = client.post(path, json=body).raise_for_status().json()["data"]
        assert replay["reused"] and replay["task_id"] == task_id
        current = read(task + "/status")
        assert current["status"] == stopped["status"] == "running"
        assert (current["stage"], current["progress"]) == (stopped["stage"], stopped["progress"])
        assert progress() == checkpoint and len(calls) == count
        print(point, "lookup", task_id, current["stage"], current["progress"], len(calls))
        if point == "fork":
            # 另一连接仅注入累计丢失。响应和调用号均来自已退出的真实 Worker。
            with closing(sqlite3.connect(database)) as db:
                db.execute("""UPDATE tasks SET execution_progress=json_set(
                    execution_progress, '$.chapter.operation_usage.requests', 0) WHERE id=?""", (task_id,))
                db.commit()
            result = execute(client, launch(), accepted)
            assert result["error_code"] == "execution_progress_invalid", result
            final = progress()
            assert final["chapter"]["operation_usage"]["requests"] == 0
            assert final["chapter"]["unvalidated_responses"] == checkpoint["chapter"]["unvalidated_responses"]
            assert final["calls"] == checkpoint["calls"] and len(calls) == 1
            assert read(CHAPTER) == before
            return
        if point == "cancel":
            client.post(task + "/cancel", json={}).raise_for_status()
            worker = launch()
            wait_for(worker, lambda: read(task + "/status")["status"] == "cancelled")
            budget = read(task + "/result")["result"]["budget"]
            for layer in ("task", "operation"):
                assert budget[layer]["used"]["requests"] == 0
                assert not any(budget[layer]["reserved"].values())
            assert not calls and read(CHAPTER) == before
            return
        result = execute(client, launch(), accepted)
        assert result["status"] == "succeeded", result
        assert len(calls) == 2 and feedback(calls[1]["request"], "find")["matches"][0]["start"] == 0
        final = progress()
        assert final["source_basis"] == checkpoint["source_basis"]
        assert len(final["calls"]) == 2 and not final["source_pending"]
        assert read(CHAPTER)["source_classifications"][0]["excerpt"] == text
        for key in ("operation_usage", "budget_usage"):
            usage = final["chapter"][key]
            assert (usage["requests"], usage["tools"]) == (2, 1)
            assert not any(usage["pending_" + k] for k in ("requests", "input", "output"))
            for side in ("input", "output"):
                assert usage[side] == sum(c["settled"][side] for c in final["calls"].values())
        assert client.post(path, json=body).raise_for_status().json()["data"]["task_id"] == task_id
        assert read(task + "/result") == result and len(calls) == 2
        print(point, task_id, len(calls))


@pytest.mark.parametrize("fault", ["unknown", "cut_body"])
def test_first_incomplete_response(fault):
    with workload(iter([("雨", fault)]), provider_handler=provider) as (client, _, calls, launch):
        def chapter():
            return client.get(CHAPTER).raise_for_status().json()["data"]

        client.patch(CHAPTER, json=dict(raw_text="雨停了。", expected_basis_version=chapter()["basis_version"])).raise_for_status()
        before = chapter()
        body = dict(request_id="incomplete", basis_version=before["basis_version"])
        path = CHAPTER + "/analysis/tasks"
        worker = launch()
        result = execute(client, worker, client.post(path, json=body))
        print(fault, result["task_id"], result["status"], result["error"], len(calls))
        assert result["status"] == "failed"
        for layer in ("task", "operation"):
            view = result["result"]["budget"][layer]
            assert view["used"]["requests"] == 1
            assert view["reserved"] == view["unknown"] and view["reserved"]["output"] > 0
        assert execute(client, worker, client.post(path, json=body)) == result
        assert len(calls) == 1 and chapter() == before


@pytest.mark.parametrize("point", ["unsaved", "saved", "verified", "committed", "withdrawn", "changed"])
def test_last_receipt(point):
    text = "雨停了。"
    answer = json.dumps(dict(classifications=[passage(text, "雨停了")]))
    options = {"tighten": '{"task":{"requests":1},"operation":{"requests":1}}'}
    with workload(iter([(answer, "stop")]), worker_env=options,
                  provider_handler=provider) as (client, database, calls, launch):
        def read(path):
            return client.get(path).raise_for_status().json()["data"]

        def chapter():
            return read(CHAPTER), read(CHAPTER + "/history")

        def progress():
            with closing(sqlite3.connect(database)) as db:
                return json.loads(db.execute("SELECT execution_progress FROM tasks WHERE id=?", (task_id,)).fetchone()[0])

        client.patch(CHAPTER, json=dict(raw_text=text, expected_basis_version=read(CHAPTER)["basis_version"])).raise_for_status()
        before = chapter()
        body = dict(request_id="last", basis_version=before[0]["basis_version"])
        path = CHAPTER + "/analysis/tasks"
        accepted = client.post(path, json=body).raise_for_status()
        task_id = accepted.json()["data"]["task_id"]
        task = "/api/v1/film/tasks/" + task_id
        committed = point == "committed"
        # 复用共用模型收件后、finish_request 入口的断点，名称沿用划分测试。
        cuts = {"unsaved": "division-unrecorded", "verified": "verified-2", "committed": "chapter-committed"}
        worker = launch(interrupt=cuts.get(point, "return-1"))
        assert worker.wait(timeout=40) == (82 if committed else 81)
        receipt, = calls
        assert receipt["response"]["choices"][0]["message"]["content"] == answer
        assert "usage" not in receipt["response"]
        saved = progress()
        record, = saved["calls"].values()
        assert record["operation"] == task_id and record["scope"] == ["chapter:0:4"]
        assert record["status"] == ("reserved" if point == "unsaved" else "received")
        responses = saved["chapter"].get("unvalidated_responses")
        if point == "unsaved" or committed:
            assert not responses
        else:
            response, = responses
            assert response["response"]["content"] == answer
            assert response["response"]["response_metadata"]["finish_reason"] == "stop"
        assert read(task + "/status")["status"] == ("succeeded" if committed else "running")
        stopped = chapter()
        assert (stopped != before) == committed
        prior = read(task + "/result") if committed else None
        replay = client.post(path, json=body).raise_for_status().json()["data"]
        assert replay["reused"] and replay["task_id"] == task_id
        assert progress() == saved and chapter() == stopped
        if point == "changed":
            client.patch(CHAPTER, json=dict(raw_text="修订。", expected_basis_version=body["basis_version"])).raise_for_status()
            stopped = chapter()
        result = execute(client, launch(interrupt="withdrawn" if point == "withdrawn" else None), accepted)
        print(point, task_id, record["status"], result["status"], result.get("error_code"), len(calls))
        if point in ("unsaved", "withdrawn", "changed"):
            assert result["status"] == "failed" and chapter() == stopped
            if point == "changed":
                assert "依据" in result["error"]
            elif point == "withdrawn":
                assert result["error_code"] == "task_access_denied"
            else:
                assert result["error_code"] == "chapter_request_unknown"
                assert result["result"]["budget"]["pending_output"] == record["output"]
        else:
            assert result["status"] == "succeeded"
            delivery = result["result"]
            after = read(CHAPTER)
            assert delivery["applied"] and delivery["adoption"] == {
                "before": before[0]["basis_version"], "after": after["basis_version"]}
            row, = after["source_classifications"]
            assert row["excerpt"] == text and delivery["goal"]["adopted_events"] == [[0, 4]]
            for layer in ("task", "operation"):
                assert delivery["budget"][layer]["remaining"]["requests"] == 0
            assert progress()["calls"] == saved["calls"]
            if committed:
                assert result == prior and chapter() == stopped
        final = chapter()
        assert client.post(path, json=body).raise_for_status().json()["data"]["task_id"] == task_id
        assert read(task + "/result") == result and chapter() == final and len(calls) == 1
