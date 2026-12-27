"""D-02 / D-03：无模型方案读写，按正式事件的承担位置核对次数和先后。"""
from uuid import uuid4

import pytest

from app.models.studio import Chapter
from tests.directing.test_api import client_for
from tests.directing.test_plan_video import CHAPTER
from tests.directing.test_store import database


async def factory(sessions, client, *, actors=False):
    items = [dict(id=k, kind="action", text=v) for k, v in [
        ("knock", "敲门三声"), ("turn", "第三声后转身"), ("leave", "离开工厂")]]
    people = []
    if actors:
        people = [dict(id=k, object_id=k+"o", name=name) for k, name in [("a", "林渡"), ("b", "阿旧")]]
        items = [dict(id="line", kind="dialogue", text="接住", participant_ids=["a", "b"],
                      participation=dict(a=dict(roles=["speaker"])), attributes=dict(speaker="阿旧")),
                 dict(id="handoff", kind="action", text="递表", participant_ids=["a", "b"])]
    async with sessions.begin() as db:
        chapter = await db.get(Chapter, "ch1")
        chapter.structured_script = dict(
            origin="manual", source_text="，".join(item["text"] for item in items),
            identity_basis=dict(status="confirmed", assignments=[]),
            objects=[dict(id=p["object_id"], name=p["name"], origin="manual") for p in people],
            scenes=[dict(id="mill", location="工厂", items=items, participants=people)])
    version = (await client.get(CHAPTER)).raise_for_status().json()["data"]["basis_version"]
    path = CHAPTER + "/shooting-plans/" + str(uuid4())
    base = dict(edit_token=str(uuid4()), name="工厂", basis_version=version, revision=0)

    async def put(*, rejected=False, **action):
        response = await client.put(path, json=dict(base, **action))
        if rejected:
            assert response.status_code == 422, response.text
            assert (await client.get(path)).json()["data"]["revision"] == base["revision"]
            return None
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
        for invalid in [dict(item_ids=[]), dict(item_ids=["wrong"]), dict(extra="改写正式剧本")]:
            await put(add_shot=dict(first, **invalid), rejected=True)
        await put(add_shot=first)
        saved = await put(add_shot=last)
        gap, = saved["shot_issues"]
        assert gap["target"] == "turn" and gap["reason"] == "缺少承担镜头"
        assert gap["shot_ids"] == [first["id"], last["id"]]
        assert gap["impact"] and gap["next_step"]
        listing = CHAPTER + "/shooting-plans"
        assert (await client.get(listing)).json()["data"][0]["storyboard_scene_count"] == 0
        fixed = await put(add_shot=shot("turn", "转身"), shot_position=2)
        assert not fixed.get("shot_issues")
        assert fixed["shots"][::2] == saved["shots"]
        assert (await client.get(listing)).json()["data"][0]["storyboard_scene_count"] == 1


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

        for start, status in [(-1, "here"), (False, "here"), (0, "exception")]:
            await put(rejected=True, apply_design=dict(shot_id=a["id"], source=plan["shot_designs"][a["id"]][0]["source"],
                                                       note="错误位置", status=status, cue_start=start))
        await place(a, 0, 0)
        await place(a, 1, 1)
        await place(c, 0, 0)
        missing = await place(b, 3, 1)
        assert missing["shot_issues"][0]["reason"] == "缺少第 3 次"
        good = await place(b, 2, 0)
        assert not good.get("shot_issues")
        uncertain = await place(a, 1, None)
        assert uncertain["shot_issues"][0]["review"]
        premature = await place(a, 1, 0.5)
        assert premature["shot_issues"][0]["reason"] == "发生次序错误"
        await place(a, 1, 1)
        extra = await place(b, 0, 2)
        assert extra["shot_issues"][0]["reason"] == "重复第 1 次"
        assert extra["shot_issues"][0]["shot_ids"] == [a["id"], b["id"]]
        assert not (await place(b, 0, None, "exception")).get("shot_issues")
        early = await put(move_shot=c["id"], shot_position=2)
        assert early["shot_issues"][0]["reason"] == "反应提前"
        assert early["shot_issues"][0]["shot_ids"] == [b["id"], c["id"]]


@pytest.mark.asyncio
async def test_manual_limits_and_unconfirmed_expression(tmp_path):
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        put = await factory(sessions, client)
        await put(requirements=dict(timings={"": dict(exact=10), "mill": dict(exact=10), "turn": dict(exact=3)}),
                  direction=dict(decisions=dict(turn="不能露出正脸")))
        a, b, c = shot("knock", "手部"), shot("turn", "背影"), shot("leave", "门外")
        await put(add_shot=dict(a, limit_seconds=2))
        plan = await put(add_shot=b)
        saved = await put(add_shot=c)
        issues = saved["shot_issues"]
        assert {row["target"] for row in issues if not row["review"]} == {"", "mill", "knock"}
        assert [row["target"] for row in issues if row["review"]] == ["turn"]
        source = plan["shot_designs"][b["id"]][0]["source"]
        fixed = await put(apply_design=dict(shot_id=b["id"], source=source, status="exception", note="侧面剪影"))
        assert not any(row["target"] == "turn" for row in fixed["shot_issues"])


@pytest.mark.asyncio
async def test_handoff_and_speaker(tmp_path):
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        put = await factory(sessions, client, actors=True)
        moves = [dict(participant=key, start="桌旁", path="伸手", end="桌旁", contact=action)
                 for key, action in [("a", "松手"), ("b", "接住")]]
        blocking = dict(handoff=dict(trigger="接住", outcome="caught", moves=moves))
        await put(direction=dict(blocking=blocking))
        line = shot("line", "反应")
        await put(add_shot=line)
        take = shot("handoff", "交接手表")
        saved = await put(add_shot=take)
        assert {row["reason"] for row in saved["shot_issues"]} == {"未安排正式对白", "发声者不一致", "交接次数不符"}
        transfer = dict(prop="表", giver="a", receiver="b", from_hand="左", to_hand="右", moment="第一秒")
        staging = dict(players=[dict(participant_id=p) for p in ["a", "b"]], transfer=transfer)
        await put(edit_shot=dict(take, staging=staging))
        beat = dict(kind="dialogue", item_id="line", start=0, seconds=2, first=1, last=2)
        updated = await put(edit_shot=dict(line, beats=[beat]))
        assert [row["reason"] for row in updated["shot_issues"]] == ["发声者不一致"]


@pytest.mark.asyncio
@pytest.mark.parametrize("owner,start", [(0, 1), (1, None)])
async def test_split_single_flash(tmp_path, owner, start):
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        put = await factory(sessions, client)
        flash = dict(ordinal=1, position="门外闪光", start=1, duration=0.2, replay=False)
        await put(direction=dict(cues=dict(turn=dict(count=1, after="", placements=[flash]))))
        original = shot("turn", "转身")
        plan = await put(add_shot=original)
        source = plan["shot_designs"][original["id"]][0]["source"]
        choice = dict(source=source, note="窗边只闪一次", status="here")
        await put(apply_design=dict(choice, shot_id=original["id"], cue_start=start))
        parts = [dict(shot("turn", "侧身"), duration=d) for d in (1, 2)]
        ids = [part["id"] for part in parts]
        saved = await put(split_shot=dict(shot_id=original["id"], kind="time", note="切到窗边", parts=parts))
        pending, = [row for row in saved["shot_issues"] if row["target"] == "turn"]
        assert pending["review"] and pending["shot_ids"] == ids
        assert "窗边只闪一次" in pending["impact"] and "门外闪光" in pending["impact"]
        assert not any(saved["shot_designs"][key][0]["status"] for key in ids)
        resolved = await put(apply_design=dict(choice, shot_id=ids[owner]))
        assert not any(row["target"] == "turn" for row in resolved["shot_issues"])
        assert resolved["shot_designs"][ids[owner]][0]["status"] == "here"
        assert not resolved["shot_designs"][ids[1-owner]][0]["status"]
        merged = str(uuid4())
        result = await put(merge_shots=dict(first=ids[0], second=ids[1], id=merged, technique="固定转跟拍"))
        assert not any(row["target"] == "turn" for row in result["shot_issues"])
        assert result["shot_designs"][merged][0]["status"] == "here"
        assert result["shot_designs"][merged][0]["note"] == "窗边只闪一次"
