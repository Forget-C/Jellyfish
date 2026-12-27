"""C-02、C-06。并行声画按原时间轴分配，切点只替换选中镜头。"""
from uuid import uuid4

import pytest

from tests.directing.test_api import client_for
from tests.directing.test_plan_video import prepare
from tests.directing.test_store import database
from .test_shooting_factory import data


@pytest.mark.asyncio
@pytest.mark.parametrize("kind", ["action", "sound", "time", "script"])
async def test_split(tmp_path, kind):
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        path, base = await prepare(sessions, client)
        data(await client.put(path, json=base))
        beats = [dict(kind="sound", start=0, seconds=5), dict(kind="pause", start=1, seconds=2),
                 dict(kind="picture", start=2, seconds=2)]
        shot = dict(id=str(uuid4()), item_ids=["gate-item"], intent="留白", picture="关门", sound="雨",
                    technique="固定", duration=5, limit_seconds=5, beats=beats, original_number=None)
        data(await client.put(path, json=dict(base, revision=1, add_shot=shot)))
        other = dict(shot, id=str(uuid4()), item_ids=["mill-item"])
        data(await client.put(path, json=dict(base, revision=2, add_shot=other)))
        left = dict(shot, id=str(uuid4()), beats=[dict(beats[0], seconds=2), dict(beats[1], seconds=1)], duration=2)
        right = dict(shot, id=str(uuid4()), technique="推近", duration=3, beats=[
            dict(beats[0], seconds=3), dict(beats[1], start=0, seconds=1), dict(beats[2], start=0)])
        split = dict(shot_id=shot["id"], kind=kind, note="门关上", parts=[left, right])
        payload = dict(base, revision=3, split_shot=split)
        for invalid in [dict(right, beats=right["beats"][:1]), dict(right, limit_seconds=None),
                        dict(right, duration=4), dict(right, item_ids=["mill-item"])]:
            rejected = dict(payload, split_shot=dict(split, parts=[left, invalid]))
            assert (await client.put(path, json=rejected)).status_code == 422
        for used in [left["id"], other["id"], shot["id"]]:
            repeated = dict(payload, split_shot=dict(split, parts=[left, dict(right, id=used)]))
            assert (await client.put(path, json=repeated)).status_code == 409
        saved = data(await client.put(path, json=payload))
        assert saved == data(await client.get(path))
        assert saved["shots"] == [left, right, other]
        assert saved["shot_splits"] == [dict(original=shot, kind=kind, note="门关上",
                                             children=[left["id"], right["id"]])]
        assert data(await client.put(path, json=payload)) == saved
        removed = data(await client.put(path, json=dict(base, revision=4, delete_shot=right["id"])))
        assert removed["shots"] == [left, other]
        assert (await client.put(path, json=payload)).status_code == 409
        assert data(await client.get(path)) == removed
