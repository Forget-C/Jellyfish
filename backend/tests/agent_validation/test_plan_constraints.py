"""D-02 / D-03：无模型方案读写，按正式事件的承担位置核对次数和先后。"""
from uuid import uuid4

import pytest

from app.models.studio import Chapter
from tests.directing.test_api import client_for
from tests.directing.test_plan_video import CHAPTER
from tests.directing.test_store import database


async def factory(sessions, client):
    items = [dict(id=k, kind="action", text=v) for k, v in [
        ("knock", "敲门三声"), ("turn", "第三声后转身"), ("leave", "离开工厂")]]
    async with sessions.begin() as db:
        chapter = await db.get(Chapter, "ch1")
        chapter.structured_script = dict(
            origin="manual", source_text="敲门三声，第三声后转身，离开工厂。",
            identity_basis=dict(status="confirmed", assignments=[]),
            scenes=[dict(id="mill", location="工厂", items=items)])
    version = (await client.get(CHAPTER)).raise_for_status().json()["data"]["basis_version"]
    path = CHAPTER + "/shooting-plans/" + str(uuid4())
    base = dict(edit_token=str(uuid4()), name="工厂", basis_version=version, revision=0)

    async def put(**action):
        response = await client.put(path, json=dict(base, **action))
        assert response.status_code == 200, response.text
        saved = response.json()["data"]
        assert (await client.get(path)).json()["data"] == saved
        base["revision"] = saved["revision"]
        return saved

    return put


def shot(item, picture):
    return dict(id=str(uuid4()), item_ids=[item], intent="跟随", picture=picture, technique="固定", duration=3)


@pytest.mark.asyncio
async def test_locate_missing_shot(tmp_path):
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        put = await factory(sessions, client)
        await put()
        first, last = shot("knock", "敲门"), shot("leave", "离开")
        await put(add_shot=first)
        saved = await put(add_shot=last)
        gap, = saved["shot_issues"]
        assert gap["target"] == "turn" and gap["reason"] == "缺少承担镜头"
        assert gap["shot_ids"] == [first["id"], last["id"]]
        assert gap["impact"] and gap["next_step"]
        fixed = await put(add_shot=shot("turn", "转身"), shot_position=2)
        assert not fixed.get("shot_issues")
        assert fixed["shots"][::2] == saved["shots"]


@pytest.mark.asyncio
async def test_cues(tmp_path):
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        put = await factory(sessions, client)

        def placement(number, start, replay=False):
            return dict(ordinal=number, position="门口", start=start, duration=1, replay=replay)

        cues = dict(knock=dict(count=3, after="", placements=[
            placement(1, 0), placement(2, 1), placement(3, 3), placement(1, 4, True)]),
                    turn=dict(count=1, after="knock", placements=[placement(1, 6)]))
        await put(direction=dict(cues=cues))
        a, b, c = shot("knock", "手部"), shot("knock", "反应与重现"), shot("turn", "转身")
        for row in [a, b, c]:
            await put(add_shot=row)
        plan = await put(add_shot=shot("leave", "离开"))

        async def place(row, i, start, status="here"):
            source = plan["shot_designs"][row["id"]][i]["source"]
            return await put(apply_design=dict(shot_id=row["id"], source=source, status=status,
                                               note="对齐落点", cue_start=start))

        await place(a, 0, 0)
        await place(a, 1, 1)
        await place(c, 0, 0)
        missing = await place(b, 3, 1)
        assert missing["shot_issues"][0]["reason"] == "缺少第 3 次"
        good = await place(b, 2, 0)
        assert not good.get("shot_issues")
        extra = await place(b, 0, 2)
        assert extra["shot_issues"][0]["reason"] == "重复第 1 次"
        assert extra["shot_issues"][0]["shot_ids"] == [a["id"], b["id"]]
        assert not (await place(b, 0, None, "exception")).get("shot_issues")
        early = await put(move_shot=c["id"], shot_position=2)
        assert early["shot_issues"][0]["reason"] == "反应提前"
        assert early["shot_issues"][0]["shot_ids"] == [b["id"], c["id"]]
