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
        assert (await client.get(path + "/receipts/once")).json() == saved.json()
        assert (await client.put(path, json=body)).status_code == 403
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
