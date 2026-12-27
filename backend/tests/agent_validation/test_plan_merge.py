"""按实际呈现顺序合镜，不能跨过未选镜头。"""
from uuid import uuid4

import pytest

from tests.directing.test_api import client_for
from tests.directing.test_plan_video import prepare
from tests.directing.test_store import database
from .test_shooting_factory import data


@pytest.mark.asyncio
async def test_merge(tmp_path):
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        path, base = await prepare(sessions, client)
        data(await client.put(path, json=base))
        beats = [dict(kind="pause", start=1, seconds=1), dict(kind="picture", start=0, seconds=2)]
        first = dict(id=str(uuid4()), item_ids=["gate-item"], intent="留白", picture="关门", sound="雨",
                     technique="固定", duration=2, limit_seconds=2, beats=beats, original_number=None)
        other = dict(first, id=str(uuid4()), picture="门外")
        last = dict(first, id=str(uuid4()), item_ids=["mill-item"], picture="转身", technique="跟拍")
        for revision, shot in enumerate((first, other, last), 1):
            data(await client.put(path, json=dict(base, revision=revision, add_shot=shot)))
        merge = dict(first=first["id"], second=last["id"], id=str(uuid4()), technique="固定转跟拍")
        assert (await client.put(path, json=dict(base, revision=4, merge_shots=merge))).status_code == 409
        before = data(await client.put(path, json=dict(base, revision=4, move_shot=last["id"], shot_position=2)))
        payload = dict(base, revision=5, merge_shots=merge)
        assert (await client.put(path, json=dict(payload, merge_shots=dict(merge, technique=" ")))).status_code == 422
        assert before == data(await client.get(path))
        saved = data(await client.put(path, json=payload))
        assert saved == data(await client.get(path))
        joined, untouched = saved["shots"]
        assert untouched == other
        assert joined["picture"] == "关门 → 转身"
        assert joined["item_ids"] == ["gate-item", "mill-item"]
        assert joined["technique"] == "固定转跟拍"
        assert joined["duration"] == 4
        assert joined["beats"] == beats + [dict(beats[0], start=3), dict(beats[1], start=2)]
        assert saved["shot_merges"][0]["originals"] == [first, last]


@pytest.mark.asyncio
@pytest.mark.parametrize("override", [dict(limit_seconds=1), dict(staging=dict(phase="退回"))])
async def test_cannot_merge_stages(tmp_path, override):
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        path, base = await prepare(sessions, client)
        data(await client.put(path, json=base))
        first = dict(id=str(uuid4()), item_ids=["gate-item"], intent="留白", picture="关门", technique="固定",
                     duration=2, staging=dict(phase="走出"))
        last = dict(first, id=str(uuid4()), **override)
        data(await client.put(path, json=dict(base, revision=1, add_shot=first)))
        before = data(await client.put(path, json=dict(base, revision=2, add_shot=last)))
        merge = dict(first=first["id"], second=last["id"], id=str(uuid4()), technique="固定")
        assert (await client.put(path, json=dict(base, revision=3, merge_shots=merge))).status_code == 409
        assert before == data(await client.get(path))
