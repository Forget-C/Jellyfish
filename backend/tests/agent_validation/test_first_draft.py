"""草稿首次分析经真实 Worker 交付候选，正式记录保持原样。"""
from hashlib import sha256
import json
from uuid import uuid4

import pytest

from tests.simplification_baseline import workload, wait_for
from .controlled import CHAPTER, provider, task_cap
from .handover import passage


@pytest.mark.parametrize('request_cap', [None, 2])
def test_first_draft(request_cap):
    text = "雨停了。"
    note = dict(id="a", text="雨季", policy_version=2, excerpt="", source_version=sha256(text.encode()).hexdigest())
    answer = dict(classifications=[passage(text, "雨停了")])
    endpoint = CHAPTER.removesuffix("/chapter") + "/drafts/analysis/tasks"
    with workload(iter([(json.dumps(answer), "stop")] * 4), worker_env=task_cap(request_cap),
                  provider_handler=provider) as (client, _, calls, launch):
        def read(path):
            return client.get(path).raise_for_status().json()["data"]

        original, history = read(CHAPTER), read(CHAPTER + "/history")
        worker = launch()
        for chapter in (None, "chapter"):
            body = dict(raw_text=text, project_id="project", chapter_id=chapter, draft_id=str(uuid4()),
                        request_id=str(uuid4()), source_explanations=[note])
            if chapter:
                body["source_classifications"] = [dict(id="manual", category="剧情正文", excerpt=text, start=0, end=4)]
            task = client.post(endpoint, json=body).raise_for_status().json()["data"]["task_id"]
            path = "/api/v1/film/tasks/" + task
            wait_for(worker, lambda: read(path + "/status")["status"] in {"failed", "succeeded"})
            data = read(path + "/result")
            assert data["status"] == "succeeded", str(data)
            result = data["result"]
            assert result["budget"]["task"]["limits"]["requests"] == (request_cap or 3)
            payload = json.loads(calls[-1]["request"]["messages"][-1]["content"])
            print(task, payload, result["goal"])
            for layer in ("operation", "task"):
                assert result["budget"][layer]["used"]["requests"] == 1
            assert result["goal"] == dict(target=[[0, 4]], remaining=[], complete=True, adopted_events=[])
            assert result["draft_id"] == body["draft_id"] and result["chapter_id"] == chapter
            assert payload["raw_text"] == text and payload["explanations"][0]["text"] == "雨季"
            if not chapter:
                client.post("/api/v1/studio/projects", json=dict(
                    id="other", name="其他项目", style="真人都市")).raise_for_status()
                follow = body | dict(request_id="other", scope="selection", previous_task_id=task,
                                     spans=[dict(start=0, end=4)], source_classifications=result["classifications"])
                for change in (dict(project_id="other"), dict(draft_id=str(uuid4()))):
                    assert client.post(endpoint, json=follow | change).status_code == 409
            else:
                assert payload["classifications"][0]["id"] == result["classifications"][0]["id"] == "manual"
            assert read(CHAPTER) == original and read(CHAPTER + "/history") == history
            replay = client.post(endpoint, json=body).raise_for_status().json()["data"]
            assert replay["reused"] and replay["task_id"] == task
            assert client.post(endpoint, json=body | dict(raw_text="晴。", source_explanations=[])).status_code == 409
            assert client.post(endpoint, json=body | dict(request_id=str(uuid4()))).status_code == 409
            assert read(path + "/result") == data
        assert len(calls) == 2

        changed = client.patch(CHAPTER, json=dict(expected_basis_version=original["basis_version"],
                                                   raw_text="另一个窗口已保存。")).raise_for_status().json()["data"]
        save = dict(expected_basis_version=changed["basis_version"], raw_text=text, source_explanations=[note],
                    source_classifications=result["classifications"],
                    draft_analysis=dict(task_id=task, draft_id=body["draft_id"]))
        assert client.patch(CHAPTER, json=save).status_code == 409
        assert read(CHAPTER)["basis_version"] == changed["basis_version"]
        follow = body | dict(request_id="local", scope="selection", previous_task_id=task,
                             spans=[dict(start=0, end=4)], source_classifications=result["classifications"])
        assert client.post(endpoint, json=follow).status_code == 409

        # 从公开的正式章首读取得事件，再由创作者确认，不预写上游结果。
        client.patch(CHAPTER, json=dict(raw_text=text, expected_basis_version=changed["basis_version"])).raise_for_status()
        first = client.post(CHAPTER + "/analysis/tasks", json=dict(request_id="prepare")).raise_for_status()
        status = "/api/v1/film/tasks/" + first.json()["data"]["task_id"] + "/status"
        wait_for(worker, lambda: read(status)["status"] in {"failed", "succeeded"})
        current = read(CHAPTER)
        event, = current["understanding"]["events"]
        decision = dict(subject="event", action="确认当前判断", reason="只确认雨停", evidence=[event])
        client.patch(CHAPTER, json=dict(expected_basis_version=current["basis_version"],
                                        relation_decisions=[decision])).raise_for_status()
        before = read(CHAPTER)
        request = body | dict(request_id="with-decision", draft_id=str(uuid4()))
        submitted = client.post(endpoint, json=request).raise_for_status()
        path = "/api/v1/film/tasks/" + submitted.json()["data"]["task_id"]
        wait_for(worker, lambda: read(path + "/status")["status"] in {"failed", "succeeded"})
        assert read(path + "/result")["status"] == "succeeded"
        payload = json.loads(calls[-1]["request"]["messages"][-1]["content"])
        print(path, payload)
        assert len(calls) == 4
        assert payload["decisions"] == before["manual_decisions"] and payload["decisions"][0]["reason"] == "只确认雨停"
        assert payload["explanations"][0]["text"] == "雨季"
        assert read(CHAPTER) == before
