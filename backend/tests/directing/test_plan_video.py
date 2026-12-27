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
