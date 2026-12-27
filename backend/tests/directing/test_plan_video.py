"""实存方案的模型选择只依赖规划能力。"""
from uuid import uuid4

import pytest

from app.models.llm import Model, ModelSettings, Provider
from app.models.studio import Chapter
from tests.directing.test_api import client_for
from tests.directing.test_store import database

CHAPTER = "/api/v1/studio/chapters/ch1"


async def prepare(sessions, client):
    async with sessions.begin() as db:
        chapter = await db.get(Chapter, "ch1")
        chapter.structured_script = dict(
            origin="manual", source_text="天亮了。下雨了。",
            identity_basis=dict(status="confirmed", assignments=[]),
            scenes=[dict(id=key, location="工厂", items=[dict(id=key+"-item", kind="action", text=text)])
                    for key, text in (("mill", "天亮了。"), ("gate", "下雨了。"))])
        db.add(Provider(tenant_id="default", id="provider", provider_key="openai", name="video",
                        base_url="http://127.0.0.1:1", api_key=""))
        await db.flush()
        for key in ("first", "other"):
            db.add(Model(id=key, name=key, provider_id="provider", category="video",
                         capability_profile={"video_modes": {"text_to_video": {
                             "supported": True, "ratios": ["16:9"], "duration_by_resolution": {"720p": [5, 8]}}}}))
        await db.flush()
        db.add(ModelSettings(tenant_id="default", id=1, default_video_model_id="first"))
    version = (await client.get(CHAPTER)).raise_for_status().json()["data"]["basis_version"]
    return CHAPTER + "/shooting-plans/" + str(uuid4()), dict(
        edit_token=str(uuid4()), name="工厂", basis_version=version, revision=0)


@pytest.mark.asyncio
async def test_default_without_credentials(tmp_path):
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        path, save = await prepare(sessions, client)
        result = (await client.put(path, json=save)).raise_for_status().json()["data"]
        assert result["video_models"] == {"mill": "first", "gate": "first"}
        assert (await client.get(path)).json()["data"] == result


@pytest.mark.asyncio
@pytest.mark.parametrize("choice", [None, "other"])
async def test_explicit_choice_and_scene_change(tmp_path, choice):
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        path, save = await prepare(sessions, client)
        created = (await client.put(path, json=dict(save, video_selection=dict(model_id=choice))))
        assert created.raise_for_status().json()["data"]["video_models"] == {"mill": choice, "gate": choice}
        update = dict(save, revision=1, video_selection=dict(scene_id="gate", model_id="first"))
        saved = (await client.put(path, json=update)).raise_for_status().json()["data"]
        assert saved["video_models"] == {"mill": choice, "gate": "first"}
        assert (await client.put(path, json=update)).json()["data"] == saved
        assert (await client.get(path)).json()["data"] == saved


@pytest.mark.asyncio
@pytest.mark.parametrize(("failure", "reason"), [
    ("disabled", "提供方已停用"), ("deleted", "模型已删除"),
    ("category", "不是视频模型"), ("duration", "缺少视频时长配置"), ("scene", "无效场次"),
])
async def test_failed_change_preserves_original(tmp_path, failure, reason):
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        path, save = await prepare(sessions, client)
        prior = (await client.put(path, json=save)).raise_for_status().json()["data"]
        async with sessions.begin() as db:
            model = await db.get(Model, "other")
            if failure == "disabled":
                (await db.get(Provider, "provider")).status = "disabled"
            if failure == "deleted":
                await db.delete(model)
            if failure == "category":
                model.category = "text"
            if failure == "duration":
                model.capability_profile = {"video_modes": {"text_to_video": {"supported": True}}}
        if failure == "disabled":
            api = "/api/v1/studio/generation-canvases"
            options = await client.get(api + "/model-options?category=video&video_planning=true")
            assert not options.json()["data"]["items"]
            detail = await client.get(api + "/models/first/capability?video_planning=true")
            assert detail.json()["data"]["capability"]
        choice = dict(scene_id="unknown" if failure == "scene" else "gate", model_id="other")
        rejected = await client.put(path, json=dict(save, revision=1, video_selection=choice))
        assert rejected.status_code == 422 and reason in rejected.text
        assert (await client.get(path)).json()["data"] == prior
        update = dict(save, revision=1, video_selection=dict(scene_id="gate", model_id=None))
        assert (await client.put(path, json=update)).json()["data"]["video_models"] == {"mill": "first", "gate": None}


@pytest.mark.asyncio
async def test_design_survives_late_selection_and_direction_edit(tmp_path):
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        path, save = await prepare(sessions, client)
        async with sessions.begin() as db:
            (await db.get(ModelSettings, 1)).default_video_model_id = None
        created = (await client.put(path, json=save)).raise_for_status().json()["data"]
        assert created["video_models"] == {"mill": None, "gate": None}
        shot = dict(id=str(uuid4()), item_ids=["gate-item"], intent="留白", picture="天色由暗转亮",
                    sound="雨声延续", technique="固定全景", duration=7,
                    staging=dict(phase="由暗转亮", continuity="雨声延续至下一镜"))
        saved = (await client.put(path, json=dict(save, revision=1, add_shot=shot))).raise_for_status().json()["data"]
        shot.update(original_number=None, limit_seconds=None)
        assert saved["shots"] == [shot]
        update = dict(save, revision=2, video_selection=dict(scene_id="gate", model_id="first"))
        assert (await client.put(path, json=update)).raise_for_status().json()["data"]["shots"] == [shot]
        change = dict(save, revision=3, direction=dict(statement="延续雨声"))
        (await client.put(path, json=change)).raise_for_status()
        result = (await client.get(path)).json()["data"]
        assert result["shots"] == [shot]
        assert result["video_models"] == {"mill": None, "gate": "first"}


@pytest.mark.asyncio
async def test_invalid_scope_or_stale_choice_cannot_update_a_plan(tmp_path):
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        path, save = await prepare(sessions, client)
        change = dict(scene_id="gate", model_id=None)
        assert (await client.put(path, json=dict(save, video_selection=change))).status_code == 422
        (await client.put(path, json=save)).raise_for_status()
        assert (await client.put(path, json=dict(save, revision=1, video_selection=dict(model_id=None)))).status_code == 422
        update = dict(save, revision=1, video_selection=change)
        read = (await client.put(path, json=update)).raise_for_status().json()["data"]
        assert read["requirements"] is None
        stale = dict(update, video_selection=dict(scene_id="gate", model_id="other"))
        assert (await client.put(path, json=stale)).status_code == 409
        assert (await client.get(path)).json()["data"] == read


@pytest.mark.asyncio
async def test_direct_position(tmp_path):
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        path, save = await prepare(sessions, client)
        (await client.put(path, json=save)).raise_for_status()
        shot = dict(id=str(uuid4()), item_ids=["mill-item"], intent="留白", picture="天亮",
                    technique="固定全景", duration=5)
        (await client.put(path, json=dict(save, revision=1, add_shot=shot))).raise_for_status()
        video = dict(shot_id=shot["id"], approach_id=shot["id"], model_id="first",
                     position=dict(position_id="dawn", purpose="video", start="天暗", end="天亮", intent="留白", handoff=""),
                     start_seconds=0, end_seconds=5, seconds=5, mode="text_to_video",
                     ratio="16:9", resolution="720p", audio=None, references=[])
        updated = await client.put(path, json=dict(save, revision=2, plan_video=[video]))
        assert updated.status_code == 200, updated.text
        assert updated.json()["data"]["video_positions"] == [video]
        assert (await client.get(path)).json()["data"] == updated.json()["data"]
        for changes, reason in [
            (dict(seconds=6), "时长"), (dict(resolution="1080p"), "分辨率"),
            (dict(mode="key_frames"), "模式"), (dict(ratio="9:16"), "画幅"),
            (dict(audio=True), "声音"), (dict(references=["image"]), "参考"),
            (dict(model_id="other"), "模型"), (dict(approach_id=str(uuid4())), "拍法"),
            (dict(end_seconds=4), "范围"), (dict(shot_id=str(uuid4())), "镜头"),
        ]:
            result = await client.put(path, json=dict(save, revision=3, plan_video=[dict(video, **changes)]))
            assert result.status_code == 422 and reason in result.text, (changes, result.text[:250])
            assert (await client.get(path)).json()["data"] == updated.json()["data"]

        async with sessions.begin() as db:
            model = await db.get(Model, "first")
            model.capability_profile = {"video_modes": {"text_to_video": {
                "supported": True, "ratios": ["16:9"], "duration_by_resolution": {
                    "720p": {"min_seconds": 2, "max_seconds": 4}, "1080p": [5, 8]}}}}
        def segment(key, start, end, seconds):
            return dict(video, start_seconds=start, end_seconds=end, seconds=seconds,
                        position=dict(video["position"], position_id=key, purpose="segment"))
        parts = [segment("early", 0, 2, 2), segment("late", 2, 5, 4)]
        for invalid in [[parts[0], parts[0]], [parts[0], dict(parts[1], start_seconds=3)],
                        [parts[0], dict(parts[1], seconds=5)], [dict(parts[0], seconds=1), parts[1]]]:
            bad = await client.put(path, json=dict(save, revision=3, plan_video=invalid))
            assert bad.status_code == 422
        change = dict(save, revision=3, plan_video=parts)
        split = await client.put(path, json=change)
        assert split.status_code == 200, split.text[:250]
        assert (await client.get(path)).json()["data"]["video_positions"] == parts
        assert (await client.put(path, json=change)).json()["data"] == split.json()["data"]

        for part, count in zip(parts, (2, 1)):
            part["segment"] = dict(action="敲门", count=count, dialogue="谁", pause="半拍",
                                   sound="敲击起至余响", sources=["dawn"])
        parts[0]["position"].update(end="右手举起，第二声落", handoff="保持机位")
        parts[1]["position"].update(start="右手举起，第二声落")
        manual = dict(save, revision=4, plan_video=parts)
        response = await client.put(path, json=manual)
        assert response.status_code == 200, response.text[:300]
        reopened = (await client.get(path)).json()["data"]
        assert reopened["video_positions"] == parts
        assert len(reopened["shots"]) == 1
        conflict = dict(parts[1], position=dict(parts[1]["position"], start="左手垂下"))
        for invalid in [conflict, dict(parts[1], segment={"count": -1}), dict(parts[1], segment=None)]:
            rejected = await client.put(path, json=dict(save, revision=5, plan_video=[parts[0], invalid]))
            assert rejected.status_code == 422
            assert (await client.get(path)).json()["data"] == reopened

        # E-06 只插入中段。左右原位置及外端不变，分别破坏两个接点。
        middle = dict(segment("middle", 2, 3, 2), segment=dict(parts[1]["segment"], count=0))
        middle["position"].update(start=parts[0]["position"]["end"], end="第三声前")
        tail = dict(parts[1], start_seconds=3, position=dict(parts[1]["position"], start="第三声前"))
        edited = [parts[0], middle, tail]
        saved = await client.put(path, json=dict(save, revision=5, plan_video=edited))
        assert saved.status_code == 200
        assert (await client.get(path)).json()["data"]["video_positions"] == edited
        for side in ("start", "end"):
            broken = dict(middle, position={**middle["position"], side: "提前转身"})
            result = await client.put(path, json=dict(save, revision=6, plan_video=[parts[0], broken, tail]))
            assert result.status_code == 422 and "动作接点" in result.text
            assert (await client.get(path)).json()["data"] == saved.json()["data"]

        mixed = [parts[0], dict(parts[1], model_id="other", seconds=5)]
        changed = await client.put(path, json=dict(save, revision=6, plan_video=mixed))
        assert changed.status_code == 200, changed.text[:300]
        current = (await client.get(path)).json()["data"]
        assert current["video_positions"] == mixed and current["shots"] == reopened["shots"]
        assert current["video_models"]["mill"] == "first"
        for values, reason in [(dict(seconds=4), "时长"), (dict(audio=True), "声音"),
                               (dict(ratio="9:16"), "画幅"), (dict(references=["image"]), "参考"),
                               (dict(model_id="missing"), "模型")]:
            rejected = await client.put(path, json=dict(save, revision=7, plan_video=[
                mixed[0], dict(mixed[1], **values)]))
            assert rejected.status_code == 422 and "late" in rejected.text and reason in rejected.text
            assert (await client.get(path)).json()["data"] == current


def test_local_reference_does_not_extend_to_adjacent_video_positions():
    from app.services.studio.plan_references import player_images

    shot = {"staging": {"players": [{
        "participant_id": "lead", "reference": {"file_id": "ordinary"},
        "spans": [{"id": "jump", "start_seconds": 2, "end_seconds": 4,
                   "reference": {"file_id": "double"}}],
    }]}}
    def files(start, end):
        return [image["file_id"] for *_, image in player_images([shot], interval=(start, end))]

    assert files(0, 2) == files(4, 8) == ["ordinary"]
    assert files(1, 3) == files(2, 4) == ["ordinary", "double"]
