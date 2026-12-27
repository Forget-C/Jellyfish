"""通过公开场次和方案入口核对实际父链、回执与操作资格。"""

from uuid import uuid4

import pytest

from app.api.identity import current_principal
from app.api.permissions import get_permission_policy
from app.core.identity import Principal, TenantMembership, UserIdentity
from app.core.permissions import ProjectAccess, ProjectPermissionPolicy
from tests.directing.test_api import client_for
from tests.directing.test_store import database

BASE = "/api/v1/studio/projects/p1/directing/chapters/ch1"
DRAFTS = "/api/v1/studio/chapters/ch1/storyboard-drafts"


class Team(ProjectPermissionPolicy):
    """隔离装配模拟同项目成员变更。"""

    user = "creator"
    tenant = "default"
    access = ProjectAccess.OPERATE

    async def access_for(self, principal, project_id):
        return self.access if project_id == "p1" else ProjectAccess.NONE

    async def current(self):
        return Principal(user=UserIdentity(user_id=self.user, display_name=self.user),
                         membership=TenantMembership(tenant_id=self.tenant, is_tenant_admin=False))

    async def resolve(self, *, tenant_id, user_id):
        assert (tenant_id, user_id) == (self.tenant, self.user)
        return await self.current()

    def overrides(self):
        return {current_principal: self.current, get_permission_policy: lambda: self}


@pytest.mark.asyncio
async def test_direct_read_and_preview_follow_chapter(tmp_path):
    team = Team()
    async with database(tmp_path) as sessions, client_for(sessions, overrides=team.overrides()) as client:
        team.access = ProjectAccess.NONE
        detail = DRAFTS + f"/{uuid4()}?project_id=p1"
        for path in (BASE, BASE + "/overview", DRAFTS + "?project_id=p1", detail):
            assert (await client.get(path)).status_code == 403
        team.access = ProjectAccess.READ
        chapter = (await client.get(BASE)).json()["data"]
        assert (await client.get(DRAFTS + "?project_id=p1")).json()["data"] == []
        draft = division(chapter)
        assert (await client.post(BASE + "/division/preview", json=draft)).status_code == 403
        assert (await client.post(BASE + "/division/tasks", json={
            "request_id": "analysis", "source_version": chapter["source_version"],
        })).status_code == 403
        assert (await client.post(detail.split("?")[0] + "/analysis?project_id=p1", json={
            "revision": 0, "stage": "division", "scenes": [], "source_version": chapter["source_version"]
        })).status_code == 403
        assert (await client.get(BASE)).json()["data"] == chapter
        team.tenant = "other"
        assert (await client.get(BASE)).status_code == 404
        assert (await client.get(detail)).status_code == 404


def division(chapter):
    return {"source_version": chapter["source_version"], "baseline": [], "members": [
        {"key": "a", "title": "前场", "span": {"start": 0, "end": 3}},
        {"key": "b", "title": "后场", "span": {"start": 3, "end": 7}}], "lineage": [], "exited_sequence_ids": []}


@pytest.mark.asyncio
async def test_receipt_requires_original_user_and_replay_requires_operation(tmp_path):
    team = Team()
    async with database(tmp_path) as sessions, client_for(sessions, overrides=team.overrides()) as client:
        path = BASE + "/division"
        draft = division((await client.get(BASE)).json()["data"])
        preview = await client.post(path + "/preview", json=draft)
        body = {"request_id": "once", "draft": draft, "preview_token": preview.json()["data"]["preview_token"]}
        saved = await client.put(path, json=body)
        assert saved.status_code == 200, saved.text
        team.access = ProjectAccess.READ
        version = saved.json()["data"]["chapter"]["current_version"]["id"]
        assert (await client.get(path + "/versions/" + version)).status_code == 200
        assert (await client.get(path + "/receipts/once")).json() == saved.json()
        assert (await client.put(path, json=body)).status_code == 403
        team.access = ProjectAccess.NONE
        assert (await client.get(path + "/versions/" + version)).status_code == 403
        assert (await client.get(path + "/history")).status_code == 403
        team.user = "other"
        team.access = ProjectAccess.OPERATE
        assert (await client.get(path + "/receipts/once")).json()["data"] is None
        assert (await client.put(path, json=body)).status_code == 409
        assert (await client.get(BASE)).json()["data"] == saved.json()["data"]["chapter"]


@pytest.mark.asyncio
async def test_shooting_explanation_retry_keeps_original_actor(tmp_path):
    team = Team()
    async with database(tmp_path) as sessions, client_for(sessions, overrides=team.overrides()) as client:
        path = BASE + "/shooting-explanations"
        source = (await client.get(BASE)).json()["data"]["source_version"]
        body = {"source_version": source, "expected_version": 0, "request_id": "one",
                "preparation": {"notes": [{"id": "place", "text": "在店内"}]}}
        saved = await client.put(path, json=body)
        assert saved.status_code == 200
        team.user = "colleague"
        assert (await client.put(path, json=body)).status_code == 409
        assert (await client.get(path, params={"source_version": source})).json() == saved.json()


@pytest.mark.asyncio
async def test_storyboard_reader_can_check_but_not_take_or_abandon(tmp_path):
    team = Team()
    async with database(tmp_path) as sessions, client_for(sessions, overrides=team.overrides()) as client:
        path = DRAFTS + f"/{uuid4()}"
        query = "?project_id=p1"
        first = {"X-Storyboard-Window": str(uuid4())}
        second = {"X-Storyboard-Window": str(uuid4())}
        draft = {"revision": 0, "stage": "division", "scenes": [],
                 "source_version": (await client.get(BASE)).json()["data"]["source_version"]}
        saved = await client.put(path + query, json=draft, headers=first)
        assert saved.status_code == 200, saved.text
        editor = path + "/editor" + query
        abandonment = path + "/abandonment" + query
        impact = (await client.get(abandonment, headers=first)).json()["data"]
        # 同浏览器换人，旧窗口号不可作为新成员的编辑凭据。
        team.user = "colleague"
        check = await client.post(editor, json={"action": "check"}, headers=first)
        assert not check.json()["data"]["editable"]
        assert (await client.post(abandonment, json=impact, headers=first)).status_code == 409
        team.user = "creator"
        team.access = ProjectAccess.READ
        check = await client.post(editor, json={"action": "check"}, headers=second)
        assert check.status_code == 200, check.text
        assert not check.json()["data"]["editable"]
        same = await client.post(editor, json={"action": "check"}, headers=first)
        assert not same.json()["data"]["editable"]
        assert (await client.post(editor, json={"action": "take", "epoch": 1}, headers=second)).status_code == 403
        assert (await client.post(abandonment, json=impact, headers=first)).status_code == 403
        team.access = ProjectAccess.OPERATE
        assert (await client.post(abandonment, json=impact, headers=second)).status_code == 409
        assert (await client.get(path + query)).json()["data"]["revision"] == saved.json()["data"]["revision"]
        assert (await client.post(abandonment, json=impact, headers=first)).is_success
        assert (await client.get(path + query)).status_code == 404
        assert (await client.put(path + query, json=draft, headers=first)).status_code == 409


@pytest.mark.asyncio
@pytest.mark.parametrize("kind", ["objects", "storyboards"])
async def test_scene_command_replay_cannot_switch_initiator(tmp_path, kind):
    from tests.directing.test_canvas_deletion import scene_path

    team = Team()
    async with database(tmp_path) as sessions, client_for(sessions, overrides=team.overrides()) as client:
        scene = await scene_path(client, sessions)
        path = scene + ("/objects/extractions/tasks" if kind == "objects" else "/storyboards")
        body = {"request_id": "one", "model_id": "delete-model"} if kind == "objects" else {
            "request_id": "one", "text_model_id": "delete-model", "mode": "faithful", "name": "我的场次"}
        saved = await client.post(path, json=body)
        assert saved.is_success, saved.text
        team.access = ProjectAccess.READ
        assert (await client.get(scene + "/storyboards/basis")).status_code == 403
        team.access = ProjectAccess.OPERATE
        team.user = "colleague"
        assert (await client.post(path, json=body)).status_code == 409
        team.user = "creator"
        assert (await client.post(path, json=body)).json()["data"]["task_id"] == saved.json()["data"]["task_id"]


@pytest.mark.asyncio
async def test_sync_receipt_cannot_switch_initiator(tmp_path):
    team = Team()
    async with database(tmp_path) as sessions, client_for(sessions, overrides=team.overrides()) as client:
        path = DRAFTS + f"/{uuid4()}"
        query = "?project_id=p1"
        draft = {"revision": 0, "stage": "division", "scenes": [],
                 "source_version": (await client.get(BASE)).json()["data"]["source_version"]}
        assert (await client.put(path + query, json=draft)).is_success
        from tests.chapter_save import save_chapter
        updated = await save_chapter(client, "/api/v1/studio/chapters/ch1", json={"raw_text":"改稿正文"})
        assert updated.is_success, updated.text
        preview = await client.get(path + "/sync-preview" + query)
        body = {"request_id": "one", "redivide": True, "version": preview.json()["data"]["version"], "choices": {}}
        saved = await client.post(path + "/sync" + query, json=body)
        assert saved.is_success, saved.text
        assert (await client.post(path + "/sync" + query, json=body)).json() == saved.json()
        team.user = "colleague"
        assert (await client.post(path + "/sync" + query, json=body)).status_code == 409


@pytest.mark.asyncio
@pytest.mark.parametrize("operation", ["resume", "cancel", "stop", "withdraw", "deny", "late_cancel", "continue"])
async def test_waiting_scene_cannot_be_claimed_by_new_editor(tmp_path, monkeypatch, operation):
    """仅授权后场，无现存任务可供查询，重开后仍应核实原授权人。"""
    from app.models.llm import ModelSettings
    from tests.directing.test_canvas_deletion import scene_path

    import asyncio
    import json
    from langchain_core.language_models.chat_models import BaseChatModel
    from langchain_core.messages import AIMessage
    from langchain_core.outputs import ChatGeneration, ChatResult
    from app.task_worker import TaskWorker

    from threading import Event
    calls = []
    entered, release = Event(), Event()
    pause = operation in {"withdraw", "deny", "late_cancel", "continue"}

    class ExternalModel(BaseChatModel):
        @property
        def _llm_type(self):
            return "waiting-confirmation"

        def _generate(self, messages, stop=None, run_manager=None, **kwargs):
            args = json.loads(messages[1].content)
            result = {"issues": []}
            if "storyboard_draft" not in args:
                source = args["script_text"]
                calls.append(source)
                if pause:
                    entered.set()
                    assert release.wait(15)
                result = {"shots": [{"id": "entry", "excerpt": source, "visible_result": {
                    "state": "fact", "text": source, "excerpt": source}}]}
            return ChatResult(generations=[ChatGeneration(message=AIMessage(content=json.dumps(result, ensure_ascii=False)))])

    monkeypatch.setattr("app.task_worker.build_langchain_chat", lambda **_: ExternalModel())
    team = Team()
    async with database(tmp_path) as sessions, client_for(sessions, overrides=team.overrides()) as client:
        await scene_path(client, sessions)
        async with sessions.begin() as db:
            db.add(ModelSettings(tenant_id="default", id=1, default_text_model_id="delete-model"))
        path = DRAFTS + f"/{uuid4()}"
        query = {"project_id": "p1"}
        first = {"X-Storyboard-Window": str(uuid4())}
        second = {"X-Storyboard-Window": str(uuid4())}
        chapter = (await client.get(BASE)).json()["data"]
        scenes = [{"id": "first", "title": "前场", "span": {"start": 0, "end": 3}},
                  {"id": "next", "title": "后场", "span": {"start": 3, "end": 7}, "predecessor_id": "first"}]
        draft = {"revision": 0, "stage": "configure", "scenes": scenes, "source_version": chapter["source_version"]}
        saved = await client.put(path, params=query, json=draft, headers=first)
        assert saved.is_success, saved.text
        body = {"revision": saved.json()["data"]["revision"], "request_id": str(uuid4()), "scene_ids": ["next"]}
        waiting = await client.post(path + "/generate", params=query, json=body, headers=first)
        assert waiting.is_success, waiting.text
        assert waiting.json()["data"]["waiting_scene_ids"] == ["next"]
        assert not waiting.json()["data"]["runs"]
        if pause:
            # 仍由原用户启动前场，等模型实收再撤回后场许可、收回操作权或取消前场。
            start = await client.post(path + "/generate", params=query, headers=first,
                                      json=dict(body, request_id=str(uuid4()), scene_ids=["first"]))
            first_id = start.json()["data"]["runs"][0]["task_id"]
            worker = TaskWorker(sessions, identity_provider=team, policy=team)
            try:
                await worker.tick()
                assert await asyncio.to_thread(entered.wait, 10)
                if operation == "deny":
                    team.access = ProjectAccess.READ
                elif operation != "continue":
                    stopped = await client.post(path + "/stop", params=query, headers=first,
                        json={"revision": body["revision"], "task_id": first_id if operation == "late_cancel" else None})
                    assert stopped.is_success, stopped.text
            finally:
                release.set()
                await asyncio.gather(*worker.jobs.values())
                worker.text_pool.shutdown(wait=True)
            team.access = ProjectAccess.OPERATE
            current = (await client.get(path, params=query)).json()["data"]
            assert calls == ["兄弟在"]
            if operation == "continue":
                assert [item["status"] for item in current["runs"]] == ["succeeded", "queued"]
                assert not current["waiting_scene_ids"]
                return
            assert len(current["runs"]) == 1
            assert current["runs"][0]["status"] == {
                "withdraw": "succeeded", "deny": "failed", "late_cancel": "cancelled"}[operation]
            assert current["waiting_scene_ids"] == ([] if operation == "withdraw" else ["next"])
            return
        team.user = "admin"
        editor = path + "/editor"
        take = await client.post(editor, params=query, json={"action": "take", "epoch": 1}, headers=second)
        assert take.is_success, take.text
        assert (await client.post(path + "/generate", params=query, json=body, headers=second)).status_code == 409
        competing = dict(body, request_id=str(uuid4()))
        assert (await client.post(path + "/generate", params=query, json=competing, headers=second)).status_code == 409
        start = await client.post(path + "/generate", params=query, headers=second,
                                  json=dict(body, request_id=str(uuid4()), scene_ids=["first"]))
        assert start.is_success, start.text
        queued = start.json()["data"]["runs"][0]
        assert queued["status"] == "queued"
        if operation != "resume":
            team.user = "creator"
            denied = await client.post(f"/api/v1/film/tasks/{queued['task_id']}/cancel", json={})
            assert denied.status_code == 404, denied.text
            team.user = "admin"
            command = {"revision": body["revision"], "task_id": queued["task_id"] if operation == "cancel" else None}
            stopped = await client.post(path + "/stop", params=query, json=command, headers=second)
            if operation == "stop":
                assert stopped.status_code == 409, stopped.text
            else:
                assert stopped.is_success, stopped.text
            state = (await client.get(path, params=query)).json()["data"]
            assert state["waiting_scene_ids"] == ["next"]
            assert state["runs"][0]["status"] == ("queued" if operation == "stop" else "cancelled")
        worker = TaskWorker(sessions)
        try:
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
        finally:
            worker.text_pool.shutdown(wait=True)
        current = (await client.get(path, params=query)).json()["data"]
        if operation == "cancel":
            assert not calls and current["waiting_scene_ids"] == ["next"]
            assert len(current["runs"]) == 1
            return
        assert current["runs"][0]["review_status"] == "passed", current["runs"]
        assert current["waiting_scene_ids"] == ["next"]
        assert calls == ["兄弟在"]
        team.user = "creator"
        assert (await client.post(editor, params=query, json={"action": "take", "epoch": 2}, headers=first)).is_success
        if operation == "stop":
            stopped = await client.post(path + "/stop", params=query, json=command, headers=first)
            assert not stopped.json()["data"]["waiting_scene_ids"]
            replay = await client.post(path + "/generate", params=query, json=body, headers=first)
            assert not replay.json()["data"]["waiting_scene_ids"]
            assert replay.json()["data"]["runs"][0]["review_status"] == "passed"
            return
        replay = await client.post(path + "/generate", params=query, json=body, headers=first)
        assert replay.json()["data"]["waiting_scene_ids"] == ["next"]
        assert len(replay.json()["data"]["runs"]) == 1
        resume = dict(body, request_id=str(uuid4()))
        attempts = []
        for _ in range(2):
            result = await client.post(path + "/generate", params=query, json=resume, headers=first)
            assert result.is_success, result.text
            assert not result.json()["data"]["waiting_scene_ids"]
            assert len(result.json()["data"]["runs"]) == 2
            attempts.append(result.json()["data"]["runs"])
        assert attempts[0] == attempts[1]


async def test_independent_chapter_revisions_preserve_restricted_production(tmp_path):
    """原文独立保存、恢复均不修改方案或已交付画布；同步必须重查制作资格。"""
    from tests.chapter_save import save_chapter

    class ProductionAccess(Team):
        restricted = False

        async def allows(self, principal, action, resource):
            if self.restricted and resource.kind == "project":
                return False
            return await super().allows(principal, action, resource)

    team = ProductionAccess()
    chapter = "/api/v1/studio/chapters/ch1"
    draft = f"{DRAFTS}/{uuid4()}"
    query = "?project_id=p1"
    async with database(tmp_path) as sessions, client_for(sessions, overrides=team.overrides()) as client:
        source = (await client.get(BASE)).raise_for_status().json()["data"]
        body = dict(stage="configure", revision=0, source_version=source["source_version"],
                    scenes=[dict(id="one", title="店铺", span=dict(start=0, end=7))])
        (await client.put(draft + query, json=body)).raise_for_status()
        canvas = (await client.post(chapter + "/canvases" + query + "&request_id=" + str(uuid4()))).raise_for_status().json()["data"]
        canvas_path = "/api/v1/studio/generation-canvases/" + canvas["id"] + query
        plan = (await client.get(draft + query)).raise_for_status().json()["data"]
        sync = (await client.get(draft + "/sync-preview" + query)).raise_for_status().json()["data"]
        team.restricted = True
        for url in (draft, draft + "/sync-preview", chapter + "/canvases"):
            assert (await client.get(url + query)).status_code == 403
        assert (await client.get(canvas_path)).status_code == 403
        command = dict(request_id=str(uuid4()), version=sync["version"], choices={})
        assert (await client.post(draft + "/sync" + query, json=command)).status_code == 403
        change = {"raw_text": "兄弟离开店铺"}
        preview = (await client.post(chapter + "/identity-preview", json=change)).raise_for_status()
        assert preview.json()["data"]["evidence"] == []
        (await save_chapter(client, chapter, json=change)).raise_for_status()
        original = (await client.get(chapter + "/history")).json()["data"][-1]
        restored = await save_chapter(client, chapter, json={"restore_record_id": original["id"]})
        assert restored.raise_for_status().json()["data"]["raw_text"] == "兄弟在店中交谈"
        team.restricted = False
        assert (await client.get(draft + query)).json()["data"] == plan
        assert (await client.get(canvas_path)).json()["data"]["document"] == canvas["document"]


@pytest.mark.asyncio
async def test_manual_preview_cannot_move_to_a_recreated_chapter(tmp_path):
    async with database(tmp_path) as sessions, client_for(sessions) as client:
        path = BASE + "/division"
        chapter = (await client.get(BASE)).json()["data"]
        draft = division(chapter)
        old = (await client.post(path + "/preview", json=draft)).json()["data"]
        chapters = "/api/v1/studio/chapters"
        assert (await client.delete(chapters + "/ch1")).is_success
        created = await client.post(chapters, json={
            "id": "ch1", "project_id": "p1", "title": "借钱", "index": 1, "raw_text": chapter["raw_text"]})
        assert created.is_success, created.text
        body = {"request_id": "manual", "draft": draft, "preview_token": old["preview_token"]}
        assert (await client.put(path, json=body)).status_code == 409
        new = (await client.post(path + "/preview", json=draft)).json()["data"]
        assert (await client.put(path, json={**body, "preview_token": new["preview_token"]})).is_success
