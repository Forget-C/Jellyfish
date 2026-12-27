"""E-05 智能接点只选已核实的使用范围，不能改表演。"""
import json
from uuid import uuid4

from tests.simplification_baseline import BACKEND, workload
from .controlled import CHAPTER
from .test_admission import execute
from .test_script_batches import setup_script
from .test_shooting_factory import TEXT, Replies, observe, lookup, data


def test_handoff():
    assert not (BACKEND / ".env").exists()
    replies = Replies()
    with workload(replies, provider_handler=observe) as (client, _, receipts, launch):
        worker = launch()
        read, _ = setup_script(client, worker, TEXT)
        scenes = [dict(id="mill", location="工厂", items=[dict(id="gate", kind="action", text="敲三声后转身")])]
        chapter = data(client.patch(CHAPTER, json=dict(expected_basis_version=read()["basis_version"],
                                                       structured_script=dict(scenes=scenes))))
        modes = dict(text_to_video=dict(supported=True, ratios=["16:9"], duration_by_resolution={"720p": [5, 8]}))
        data(client.post("/api/v1/llm/models", json=dict(id="video", name="12秒", category="video",
             provider_id="provider", capability_profile=dict(video_modes=modes))))
        path = CHAPTER + "/shooting-plans/" + str(uuid4())
        save = dict(edit_token=str(uuid4()), name="门外", basis_version=chapter["basis_version"])
        data(client.put(path, json=dict(save, revision=0, video_selection=dict(model_id="video"))))
        key = str(uuid4())
        shot = dict(id=key, item_ids=["gate"], intent="求援", picture="敲三声后转身", technique="连续跟拍", duration=12)
        data(client.put(path, json=dict(save, revision=1, add_shot=shot)))
        states = ["举手", "第二声后，手向门移动", "第三声已落，尚未转身", "背向门"]
        parts = [dict(shot_id=key, approach_id=key, model_id="video", mode="text_to_video",
                      ratio="16:9", resolution="720p", start_seconds=start, end_seconds=end, seconds=5,
                      position=dict(position_id=f"p{i}", purpose="segment", start=states[i], end=states[i+1]),
                      segment=dict(count=count, dialogue=line, pause="停半秒" if i == 1 else ""))
                 for i, (start, end, count, line) in enumerate([(0, 5, 2, ""), (5, 7, 1, "开"), (7, 12, 0, "门")])]
        initial = data(client.put(path, json=dict(save, revision=2, plan_video=parts)))
        choice = dict(shot_id=key, reason="第三声后接续", ends=[7, 12])
        replies.queue.extend([(lookup, "tool_calls"), (json.dumps(choice), "stop")])
        request = dict(edit_token=save["edit_token"], request_id=str(uuid4()), revision=3, storyboard=True,
                       target="mill", structure=dict(action="handoff", ids=[key], guidance="不要重放第三声"))
        task = execute(client, worker, client.post(path + "/direction-tasks", json=request))
        assert task["status"] == "succeeded", task.get("error")
        assert len(receipts) == 3
        board = json.loads(receipts[-1]["request"]["messages"][-1]["content"])["storyboard"]
        assert board["structure"] == request["structure"] and board["shots"][0]["intent"] == "求援"
        assert board["positions"] == initial["video_positions"]
        assert board["ranges"] == [[0, 5, 5], [0, 7, 8], [5, 7, 5], [5, 12, 8], [7, 12, 5]]
        assert data(client.get(path)) == initial
        for change in (dict(ends=[12]), dict(ends=[7]), dict(seconds=7), dict(ends=["7", "12"])):
            replies.queue.extend([(lookup, "tool_calls"), (json.dumps(dict(choice, **change)), "stop")])
            bad = execute(client, worker, client.post(path + "/direction-tasks",
                          json=dict(request, request_id=str(uuid4()))))
            assert bad["status"] == "failed" and not bad.get("result"), change
        profile = "/api/v1/llm/models/video"
        modes["text_to_video"]["duration_by_resolution"]["720p"] = [8]
        data(client.patch(profile, json=dict(capability_profile=dict(video_modes=modes))))
        blocked = client.post(path + "/direction-tasks", json=dict(request, request_id=str(uuid4())))
        assert blocked.status_code == 422 and "p0" in blocked.text and "换模型" in blocked.text
        assert client.put(path, json=dict(save, revision=3, adopt_structure=task["task_id"])).status_code == 409
        assert data(client.get(path)) == initial
        modes["text_to_video"]["duration_by_resolution"]["720p"] = [5, 8]
        data(client.patch(profile, json=dict(capability_profile=dict(video_modes=modes))))
        saved = data(client.put(path, json=dict(save, revision=3, adopt_structure=task["task_id"])))
        assert data(client.get(path)) == saved and saved["shots"] == initial["shots"]
        a, b = saved["video_positions"]
        assert (a["end_seconds"], a["seconds"], b["start_seconds"], b["seconds"]) == (7, 8, 7, 5)
        assert a["position"]["end"] == b["position"]["start"] == states[2]
        assert a["segment"]["count"] == 3 and b["segment"]["count"] == 0
        assert a["segment"]["pause"] == "停半秒"
        assert a["segment"]["dialogue"] + b["segment"]["dialogue"] == "开门"
        assert len(receipts) == 11
        data(client.put(path, json=dict(save, revision=4, plan_video=parts)))

        def invalidate(payload):
            modes["text_to_video"]["duration_by_resolution"]["720p"] = [8]
            data(client.patch(profile, json=dict(capability_profile=dict(video_modes=modes))))
            return lookup(payload)

        replies.queue.extend([(invalidate, "tool_calls"), (json.dumps(choice), "stop")])
        stale = execute(client, worker, client.post(path + "/direction-tasks",
                        json=dict(request, revision=5, request_id=str(uuid4()))))
        assert stale["status"] == "failed" and replies.paths == ["/v1/chat/completions"] * 12
        modes["text_to_video"]["duration_by_resolution"]["720p"] = [5, 8, 12]
        data(client.patch(profile, json=dict(capability_profile=dict(video_modes=modes))))
        single = client.post(path + "/direction-tasks", json=dict(request, revision=5, request_id=str(uuid4())))
        assert single.status_code == 409 and "单段" in single.text
