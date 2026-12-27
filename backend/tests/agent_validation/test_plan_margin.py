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
