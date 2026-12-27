"""E-02、E-07 无模型。逐位置保留选择，接入与规划分开。"""
from uuid import uuid4

import pytest

from app.models.llm import Provider
from tests.directing.test_api import client_for
from tests.directing.test_plan_video import prepare
from tests.directing.test_store import database
from .test_shooting_factory import data


@pytest.mark.asyncio
async def test_mixed_positions(tmp_path):
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        path, base = await prepare(sessions, client)
        data(await client.put(path, json=base))
        key = str(uuid4())
        shot = dict(id=key, item_ids=["gate-item"], intent="留白", picture="关门", technique="固定", duration=5)
        data(await client.put(path, json=dict(base, revision=1, add_shot=shot)))
        rows = [dict(shot_id=key, approach_id=key, model_id=model, mode="text_to_video",
                     position=dict(position_id=name, purpose="segment"), ratio="16:9", resolution="720p",
                     seconds=5, start_seconds=start, end_seconds=end)
                for name, model, start, end in [("left", "other", 0, 2), ("right", "first", 2, 5)]]
        initial = data(await client.put(path, json=dict(base, revision=2, plan_video=rows)))
        async with sessions.begin() as db:
            (await db.get(Provider, "provider")).status = "disabled"
        change = [rows[0], dict(rows[1], model_id="other")]
        rejected = await client.put(path, json=dict(base, revision=3, plan_video=change))
        assert rejected.status_code == 422 and "right" in rejected.text and "停用" in rejected.text
        assert data(await client.get(path)) == initial
        moved = [dict(rows[1], start_seconds=0, end_seconds=3), dict(rows[0], start_seconds=3, end_seconds=5)]
        saved = data(await client.put(path, json=dict(base, revision=3, plan_video=moved)))
        assert [(r["position"]["position_id"], r["model_id"]) for r in saved["video_positions"]] == [
            ("right", "first"), ("left", "other")]
        assert data(await client.get(path)) == saved
        merged = dict(rows[0], position=dict(position_id="left", purpose="video"), end_seconds=5)
        joined = data(await client.put(path, json=dict(base, revision=4, plan_video=[merged])))
        assert joined["video_positions"][0]["model_id"] == "other"
