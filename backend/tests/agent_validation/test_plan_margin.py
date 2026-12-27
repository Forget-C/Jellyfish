"""E-04 固定第三声接点，离散时长不能缩短表演或延长本镜。"""
from uuid import uuid4

import pytest

from tests.directing.test_api import client_for
from tests.directing.test_plan_video import prepare
from tests.directing.test_store import database
from .test_shooting_factory import data


@pytest.mark.asyncio
async def test_discrete_margin(tmp_path):
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        path, base = await prepare(sessions, client)
        data(await client.put(path, json=base))
        shot = dict(id=str(uuid4()), item_ids=["gate-item"], intent="交代来意", picture="敲门后转身",
                    sound="第三声第七秒落下", technique="连续跟拍", duration=12, limit_seconds=12)
        original = data(await client.put(path, json=dict(base, revision=1, add_shot=shot)))
        state = "第三声已落，尚未转身"
        common = dict(shot_id=shot["id"], approach_id=shot["id"], model_id="first",
                      mode="text_to_video", ratio="16:9", resolution="720p")
        first = dict(common, start_seconds=0, end_seconds=7, seconds=8,
                     position=dict(position_id="door", purpose="segment", start="举手", end=state,
                                   intent="敲门", handoff="保持状态，不多敲或提前转身"),
                     segment=dict(count=3, sound="第七秒第三声落下"))
        last = dict(common, start_seconds=7, end_seconds=12, seconds=5,
                    position=dict(position_id="turn", purpose="segment", start=state, end="背对门",
                                  intent="转身", handoff=""), segment=dict(count=0, sound="不重放第三声"))
        for invalid in [dict(first, seconds=7), dict(first, seconds=5), dict(first, end_seconds=8)]:
            rejected = await client.put(path, json=dict(base, revision=2, plan_video=[invalid, last]))
            assert rejected.status_code == 422
            assert data(await client.get(path)) == original
        saved = data(await client.put(path, json=dict(base, revision=2, plan_video=[first, last])))
        assert data(await client.get(path)) == saved
        assert saved["shots"] == original["shots"]
        assert [(v["start_seconds"], v["end_seconds"], v["seconds"], v["segment"]["count"])
                for v in saved["video_positions"]] == [(0, 7, 8, 3), (7, 12, 5, 0)]
        # 已明确的两段无法再组合，不应启动创作任务。
        direct = await client.post(path + "/direction-tasks", json=dict(
            edit_token=base["edit_token"], request_id=str(uuid4()), revision=3, storyboard=True,
            target="gate", structure=dict(action="handoff", ids=[shot["id"]], guidance="第三声后接续")))
        assert direct.status_code == 409 and "直配" in direct.text, direct.text

        for revision, bridge in enumerate([dict(kind="last_frame", position_id="door"),
                                           dict(kind="manual")], start=3):
            first["segment"]["bridge"] = bridge
            saved = data(await client.put(path, json=dict(base, revision=revision, plan_video=[first, last])))
            assert data(await client.get(path)) == saved
            assert saved["video_positions"][0]["segment"]["bridge"] == bridge
            assert saved["video_positions"][1]["references"] == []

        for bridge, code in [(dict(kind="last_frame", position_id="turn"), 422),
                             (dict(kind="manual", file_id="fake"), 422),
                             (dict(kind="alternative", file_id="missing"), 409)]:
            first["segment"]["bridge"] = bridge
            rejected = await client.put(path, json=dict(base, revision=5, plan_video=[first, last]))
            assert rejected.status_code == code
            assert data(await client.get(path)) == saved

        first["segment"]["bridge"] = dict(kind="manual")
        middle = dict(last, end_seconds=9, position=dict(last["position"], position_id="pause", end=state))
        data(await client.put(path, json=dict(base, revision=5, plan_video=[first, middle, dict(last, start_seconds=9)])))
        protected = await client.post(path + "/direction-tasks", json=dict(
            edit_token=base["edit_token"], request_id=str(uuid4()), revision=6, storyboard=True,
            target="gate", structure=dict(action="handoff", ids=[shot["id"]], guidance="第三声后接续")))
        assert protected.status_code == 409 and "承接画面" in protected.text

        first["segment"]["bridge"] = dict(kind="follow_still", still_id="light")
        assert (await client.put(path, json=dict(base, revision=6, plan_video=[first, last]))).status_code == 409
        still = dict(shot_id=shot["id"], approach_id=shot["id"],
                     position=dict(position_id="light", purpose="image", intent="门前光线"))
        data(await client.put(path, json=dict(base, revision=6, plan_still=still)))
        waiting = data(await client.put(path, json=dict(base, revision=7, plan_video=[first, last])))
        assert waiting["video_positions"][0]["segment"]["bridge"] == first["segment"]["bridge"]
        assert data(await client.get(path)) == waiting


@pytest.mark.asyncio
async def test_equal_segments_keep_distinct_prompts_and_basis(tmp_path):
    """G-02 同镜等长片段按位置重读。错误用途、位置或拍法不得改写前段。"""
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        path, base = await prepare(sessions, client)
        data(await client.put(path, json=base))
        key = str(uuid4())
        shot = dict(id=key, item_ids=["gate-item"], intent="转身", picture="门前",
                    sound="第三声落下", technique="跟拍", duration=10)
        data(await client.put(path, json=dict(base, revision=1, add_shot=shot)))
        common = dict(shot_id=key, approach_id=key, model_id="first", mode="text_to_video",
                      ratio="16:9", resolution="720p", seconds=5)
        state = "第三声已落"
        first = dict(common, start_seconds=0, end_seconds=5, segment=dict(action="敲门", count=3),
                     position=dict(position_id="a", purpose="segment", start="举手", end=state, intent="敲门"))
        last = dict(common, start_seconds=5, end_seconds=10, segment=dict(action="转身", count=0),
                    position=dict(position_id="b", purpose="segment", start=state, end="背对门", intent="转身"))
        data(await client.put(path, json=dict(base, revision=2, plan_video=[first, last])))
        head = dict(shot_id=key, approach_id=key, position_id="a", purpose="segment", text="敲三声")
        saved = data(await client.put(path, json=dict(base, revision=3, write_prompt=head)))
        assert saved["position_prompts"][0]["text"] == "敲三声"
        tail = dict(head, position_id="b", text="第三声后转身")
        for change in [dict(purpose="video"), dict(position_id="c"), dict(approach_id=str(uuid4())), dict(text=" ")]:
            denied = await client.put(path, json=dict(base, revision=4, write_prompt=dict(tail, **change)))
            assert denied.status_code == 422
            assert data(await client.get(path)) == saved
        receipt = data(await client.put(path, json=dict(base, revision=4, write_prompt=tail)))
        assert data(await client.get(path)) == receipt
        prompts = {v["position_id"]: v for v in receipt["position_prompts"]}
        assert prompts["a"] == saved["position_prompts"][0]
        assert prompts["b"]["text"] == "第三声后转身"
        assert prompts["a"]["basis"]["position"]["segment"]["count"] == 3
        assert prompts["b"]["basis"]["position"]["segment"]["count"] == 0
