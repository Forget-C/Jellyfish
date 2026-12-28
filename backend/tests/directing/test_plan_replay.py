"""同一方案首存与场次选图重放只查回正式值。"""
from uuid import uuid4

import pytest

from app.models.studio import Chapter
from tests.directing.test_api import client_for
from tests.directing.test_plan_video import CHAPTER, prepare
from tests.directing.test_store import database


@pytest.mark.asyncio
async def test_plan_creation_and_look_choice_replay(tmp_path):
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        path, save = await prepare(sessions, client)
        async with sessions.begin() as db:
            chapter = await db.get(Chapter, "ch1")
            chapter.structured_script = dict(
                origin="manual", source_text="天亮了。",
                identity_basis=dict(status="confirmed", assignments=[]),
                objects=[dict(id="worker", name="工人", origin="manual")],
                scenes=[dict(id="mill", participants=[dict(id="p", object_id="worker", name="工人")],
                             items=[dict(id="work", kind="action", text="天亮了。", participant_ids=["p"])])])
        save["basis_version"] = (await client.get(CHAPTER)).raise_for_status().json()["data"]["basis_version"]

        async def put(body):
            return (await client.put(path, json=body)).raise_for_status().json()["data"]

        initial = await put(save)
        assert await put(save) == initial
        assert (await client.put(path, json=dict(save, shooting_order=[]))).status_code == 409
        clear = dict(save, revision=1, look_photo=dict(scene_id="mill", participant_id="p", item_id="work", photo=None))
        cleared = await put(clear)
        assert cleared["revision"] == 2
        assert await put(clear) == cleared
        assert (await client.put(path, json=dict(clear, edit_token=str(uuid4())))).status_code == 409
        changed = dict(clear, look_photo=dict(clear["look_photo"], no_look_photo=True))
        assert (await client.put(path, json=changed)).status_code == 409
        later = await put(dict(save, revision=2, name="新名称"))
        assert (await client.put(path, json=clear)).status_code == 409
        assert await put(save) == later
        assert (await client.get(path)).json()["data"] == later
