"""从项目进入新建引导，到正式创建、修改与重读，逐次核实资格。"""
from uuid import uuid4

import pytest

from app.api.identity import current_principal
from app.api.permissions import get_permission_policy
from app.main import app
from tests.test_file_access_api import Members
from tests.test_project_cover_api import api


@pytest.fixture
def members(monkeypatch):
    policy = Members()
    policy.tenant = "default"
    policy.user = "writer"
    policy.operate = {"project"}
    policy.read = {"project"}
    monkeypatch.setitem(app.dependency_overrides, current_principal, policy.current)
    monkeypatch.setitem(app.dependency_overrides, get_permission_policy, lambda: policy)
    return policy


async def test_guide_and_creation_recheck_access_before_replaying(api, members):
    guide = "chapters/drafts/creation-access?project_id=project"
    body = dict(project_id="project", id=str(uuid4()), title="雾", index=1, raw_text="天亮", request_id="first")
    path = "chapters/" + body["id"]
    assert (await api.get(guide)).status_code == 200
    members.operate.clear()
    assert (await api.post("chapters", json=body)).status_code == 403
    assert (await api.get(path)).status_code == 404
    assert (await api.get(guide)).status_code == 403
    assert (await api.post("chapters/identity-preview", json=body)).status_code == 403
    members.operate.add("project")
    created = await api.post("chapters", json=body)
    assert created.status_code == 201, created.text
    assert (await api.post("chapters", json=body)).json() == created.json()
    members.operate.clear()
    assert (await api.post("chapters", json=body)).status_code == 403
    members.user = "another"
    assert (await api.get(path)).json()["data"]["raw_text"] == "天亮"
    members.operate.add("project")
    assert (await api.post("chapters", json=body)).status_code == 409
    members.tenant = "other"
    assert (await api.get(guide)).status_code == 404
    assert (await api.post("chapters", json=body)).status_code == 404


async def test_existing_chapter_cannot_change_projects_even_for_operator(api, members):
    members.operate.update({None, "other"})
    assert (await api.post("projects", json={"id": "other", "name": "另一项目", "style": "真人都市"})).status_code == 201
    body = dict(project_id="project", id=str(uuid4()), title="雾", index=1, raw_text="天亮")
    path = "chapters/" + body["id"]
    created = (await api.post("chapters", json=body)).json()["data"]
    preview = path + "/identity-preview"
    update = dict(raw_text="天黑", expected_basis_version=created["basis_version"], request_id="change")
    for invalid in [{"project_id": "other"}, {"project_id": None}, {"project_id": "other", "restore_record_id": 1}]:
        assert (await api.post(preview, json={**update, **invalid})).status_code == 422
        assert (await api.patch(path, json={**update, **invalid})).status_code == 422
    analysis = dict(project_id="other", chapter_id=body["id"], draft_id=str(uuid4()), raw_text="天黑", request_id="analysis")
    assert (await api.post("chapters/drafts/analysis/tasks", json=analysis)).status_code == 404
    assert (await api.post(path + "/analysis/tasks", json={"request_id": "formal", "project_id": "other"})).status_code == 422
    assert (await api.get(path)).json()["data"]["raw_text"] == "天亮"
    assert (await api.get(path)).json()["data"]["project_id"] == "project"
    assert (await api.post(preview, json=update)).status_code == 200
    members.operate.remove("project")
    assert (await api.patch(path, json=update)).status_code == 403
    assert (await api.post(preview, json=update)).status_code == 403
    assert (await api.get(path)).json()["data"]["raw_text"] == "天亮"
    members.operate.add("project")
    updated = await api.patch(path, json={**update, "project_id": "project"})
    assert updated.status_code == 200, updated.text
    assert (await api.patch(path, json={**update, "project_id": "project"})).json() == updated.json()
    members.operate.clear()
    assert (await api.patch(path, json={**update, "project_id": "project"})).status_code == 403
    assert (await api.delete(path)).status_code == 403
    assert (await api.get(path)).json()["data"]["raw_text"] == "天黑"


async def test_chapter_draft_id_must_be_valid_and_not_reveal_other_tenant(api, members):
    body = dict(project_id="project", id=str(uuid4()), title="雾", index=1)
    for key in ("", "invalid id", "x" * 65):
        assert (await api.post("chapters", json={**body, "id": key})).status_code == 422
    assert (await api.post("chapters", json=body)).status_code == 201
    members.tenant = "another"
    members.user = "owner"
    assert (await api.post("projects", json={"id": "other", "name": "其他项目", "style": "真人都市"})).status_code == 201
    rejected = await api.post("chapters", json={**body, "project_id": "other"})
    assert rejected.status_code == 400
    assert "雾" not in rejected.text
    assert (await api.get("chapters/" + body["id"])).status_code == 404
