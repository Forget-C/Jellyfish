"""C-08 以连续主位置为替代范围，备选独立计段。"""
from uuid import uuid4

import pytest

from tests.directing.test_api import client_for
from tests.directing.test_plan_video import prepare
from tests.directing.test_store import database
from .test_shooting_factory import data


def video(shot, approach, key, start, end, purpose="segment"):
    return dict(shot_id=shot, approach_id=approach, model_id="first", seconds=8,
                mode="text_to_video", ratio="16:9", resolution="720p",
                start_seconds=start, end_seconds=end, segment=dict(action="敲门"),
                position=dict(position_id=key, purpose=purpose, intent="跟拍",
                              start=f"第{start}秒", end=f"第{end}秒", handoff="保持动作"))


async def setup_plan(client, sessions):
    path, base = await prepare(sessions, client)
    data(await client.put(path, json=base))
    key = str(uuid4())
    shot = dict(id=key, item_ids=["gate-item"], intent="交代来意", picture="敲门后转身",
                sound="敲门声", technique="连续跟拍", duration=12, limit_seconds=12)
    data(await client.put(path, json=dict(base, revision=1, add_shot=shot)))
    rows = [video(key, key, k, i*4, i*4+4) for i, k in enumerate("abc")]
    main = data(await client.put(path, json=dict(base, revision=2, plan_video=rows)))
    return path, base, key, main


@pytest.mark.asyncio
@pytest.mark.parametrize(("scope", "cuts"), [("abc", [0, 5, 12]), ("bc", [4, 12]), ("b", [4, 5, 8])])
async def test_independent_positions(tmp_path, scope, cuts):
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        path, base, key, main = await setup_plan(client, sessions)
        alt = str(uuid4())
        positions = [video(key, alt, str(i), a, b, "video" if len(cuts) == 2 else "segment")
                     for i, (a, b) in enumerate(zip(cuts, cuts[1:]))]
        change = dict(base, revision=3, plan_alternative=dict(source_ids=list(scope), positions=positions))
        saved = data(await client.put(path, json=change))
        [take] = saved["alternatives"]
        assert not take["selected"] and take["source_ids"] == list(scope)
        assert [row["end_seconds"] for row in take["positions"]] == cuts[1:]
        assert saved["shots"] == main["shots"] and saved["video_positions"] == main["video_positions"]
        assert data(await client.put(path, json=change)) == data(await client.get(path)) == saved


@pytest.mark.asyncio
async def test_ambiguous_ranges_do_not_change_plan(tmp_path):
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        path, base, key, main = await setup_plan(client, sessions)
        alt = str(uuid4())
        current = dict(source_ids=["a", "b"], positions=[video(key, alt, "side", 0, 8, "video")])
        saved = data(await client.put(path, json=dict(base, revision=3, plan_alternative=current)))
        for scope, a, b, identity in [
                ("bc", 4, 12, str(uuid4())), ("a", 0, 4, str(uuid4())), ("ac", 0, 8, str(uuid4())),
                ("ba", 0, 8, str(uuid4())), ("ab", 0, 7, str(uuid4())), ("ab", 0, 8, key),
                ("c", 8, 12, alt), ("x", 8, 12, str(uuid4()))]:
            take = dict(source_ids=list(scope), positions=[video(key, identity, "v", a, b, "video")])
            rejected = await client.put(path, json=dict(base, revision=4, plan_alternative=take))
            assert rejected.status_code == 422, scope
            assert data(await client.get(path)) == saved
        rows = main["video_positions"]
        rows[1]["end_seconds"] = rows[2]["start_seconds"] = 9
        assert (await client.put(path, json=dict(base, revision=4, plan_video=rows))).status_code == 422
        assert data(await client.get(path)) == saved


@pytest.mark.asyncio
async def test_choose_once_per_scope_and_restore(tmp_path):
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        path, base, key, main = await setup_plan(client, sessions)
        choices = [str(uuid4()) for _ in range(3)]
        saved = main
        for alt, k, start in zip(choices, "aac", [0, 0, 8]):
            row = dict(source_ids=[k], positions=[video(key, alt, "v", start, start + 4, "video")])
            saved = data(await client.put(path, json=dict(base, revision=saved["revision"], plan_alternative=row)))
        for index, selected, expected in [(0, True, [True, False, False]), (2, True, [True, False, True]),
                                          (1, True, [False, True, True]), (1, False, [False, False, True])]:
            choice = dict(approach_id=choices[index], selected=selected)
            change = dict(base, revision=saved["revision"], choose_alternative=choice)
            saved = data(await client.put(path, json=change))
            assert [row["selected"] for row in saved["alternatives"]] == expected
            assert data(await client.put(path, json=change)) == data(await client.get(path)) == saved
            assert saved["shots"] == main["shots"] and saved["video_positions"] == main["video_positions"]


@pytest.mark.asyncio
async def test_actual_cut_replaces_shot_not_segments(tmp_path):
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        path, base, key, main = await setup_plan(client, sessions)
        [shot] = main["shots"]
        alt = dict(source_ids=["a"], positions=[video(key, str(uuid4()), "side", 0, 4, "video")])
        data(await client.put(path, json=dict(base, revision=3, plan_alternative=alt)))
        parts = [dict(shot, id=str(uuid4()), duration=n) for n in (4, 8)]
        split = dict(shot_id=key, kind="time", note="第四秒切入", parts=parts)
        saved = data(await client.put(path, json=dict(base, revision=4, split_shot=split)))
        assert saved == data(await client.get(path))
        assert saved["shots"] == parts
        left, right = (part["id"] for part in parts)
        assert [(row["shot_id"], row["start_seconds"], row["end_seconds"])
                for row in saved["video_positions"]] == [(left, 0, 4), (right, 0, 4), (right, 4, 8)]
        [take] = saved["alternatives"]
        assert take["positions"][0]["shot_id"] == left
        choice = dict(approach_id=alt["positions"][0]["approach_id"], selected=True)
        chosen = data(await client.put(path, json=dict(base, revision=5, choose_alternative=choice)))
        assert chosen["alternatives"][0]["selected"]
        merged = dict(first=left, second=right, id=str(uuid4()), technique="连续跟拍")
        rejected = await client.put(path, json=dict(base, revision=6, merge_shots=dict(merged, id=key)))
        assert rejected.status_code == 409
        assert data(await client.get(path)) == chosen
        joined = data(await client.put(path, json=dict(base, revision=6, merge_shots=merged)))
        assert joined == data(await client.get(path))
        assert joined["video_positions"] == [dict(row, shot_id=merged["id"], approach_id=merged["id"])
                                             for row in main["video_positions"]]
        assert joined["alternatives"][0]["selected"]
        assert joined["alternatives"][0]["positions"][0]["shot_id"] == merged["id"]


@pytest.mark.asyncio
async def test_prompt_with_retimed_position_stays_on_original(tmp_path):
    """位置编号相同但范围已改，不能把旧正文当成新范围的完整对应。"""
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        path, base, key, main = await setup_plan(client, sessions)
        prompt = dict(shot_id=key, approach_id=key, position_id="a", purpose="segment", text="四秒内敲三声")
        written = data(await client.put(path, json=dict(base, revision=3, write_prompt=prompt)))
        positions = main["video_positions"]
        positions[0]["end_seconds"] = positions[1]["start_seconds"] = 3
        data(await client.put(path, json=dict(base, revision=4, plan_video=positions)))
        parts = [dict(main["shots"][0], id=str(uuid4()), duration=n) for n in (3, 9)]
        split = dict(shot_id=key, kind="time", note="切点调整", parts=parts)
        saved = data(await client.put(path, json=dict(base, revision=5, split_shot=split)))
        assert saved == data(await client.get(path))
        assert not saved.get("position_prompts")
        assert saved["production_history"]["position_prompts"] == written["position_prompts"]


@pytest.mark.asyncio
async def test_incompatible_handoff_retained_for_review(tmp_path):
    """旧镜各自合法，合镜后两个动作接点不一致，不能变成可执行的连续片段。"""
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        path, base, key, main = await setup_plan(client, sessions)
        parts = [dict(main["shots"][0], id=str(uuid4()), duration=n) for n in (4, 8)]
        split = dict(shot_id=key, kind="time", note="第四秒", parts=parts)
        saved = data(await client.put(path, json=dict(base, revision=3, split_shot=split)))
        first = saved["video_positions"][0]
        first["position"]["end"] = "已经离开"
        data(await client.put(path, json=dict(base, revision=4, plan_video=[first])))
        merge = dict(first=parts[0]["id"], second=parts[1]["id"], id=str(uuid4()), technique="按阶段保留")
        joined = data(await client.put(path, json=dict(base, revision=5, merge_shots=merge)))
        assert joined == data(await client.get(path))
        assert not joined["video_positions"]
        assert first in joined["production_history"]["video_positions"]
        stale = dict(base, revision=5, plan_video=[first])
        assert (await client.put(path, json=stale)).status_code == 409
        assert data(await client.get(path)) == joined
