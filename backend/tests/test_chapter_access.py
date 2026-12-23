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


async def test_chapter_history_and_personal_receipt_after_downgrade(api, members):
    body = dict(project_id="project", id=str(uuid4()), title="初稿", raw_text="微光", index=1, request_id="original")
    path = "chapters/" + body["id"]
    created = (await api.post("chapters", json=body)).json()["data"]
    members.operate.clear()
    members.read.clear()
    assert (await api.get(path + "/history")).status_code == 403
    assert (await api.get(path + "/receipts/original")).status_code == 403
    members.read.add("project")
    assert (await api.get(path + "/receipts/original")).json()["data"] == created
    assert (await api.post("chapters", json=body)).status_code == 403
    members.user = "reader"
    assert (await api.get(path + "/receipts/original")).status_code == 404
    records = (await api.get(path + "/history")).json()["data"]
    assert [record["raw_text"] for record in records] == ["微光"]
    members.tenant = "other"
    assert (await api.get(path + "/history")).status_code == 404


async def test_restore_requires_current_operation_rights_and_records_the_new_saver(api, members):
    body = dict(project_id="project", id=str(uuid4()), title="初稿", raw_text="微光", index=1)
    path = "chapters/" + body["id"]
    created = (await api.post("chapters", json=body)).json()["data"]
    original, = (await api.get(path + "/history")).json()["data"]
    draft = f"{path}/history/{original['id']}/draft?project_id=project"
    updated = (await api.patch(path, json=dict(
        raw_text="暮色", expected_basis_version=created["basis_version"]))).json()["data"]
    restore = dict(restore_record_id=original["id"], expected_basis_version=updated["basis_version"], request_id="restore")
    members.user = "editor"
    members.operate.clear()
    assert (await api.get(draft)).status_code == 403
    assert (await api.patch(path, json=restore)).status_code == 403
    members.operate.add("project")
    other = dict(body, id=str(uuid4()), index=2)
    assert (await api.post("chapters", json=other)).status_code == 201
    assert (await api.get(draft.replace(body["id"], other["id"]))).status_code == 404
    assert (await api.get(draft + "-different")).status_code == 404
    assert (await api.get(draft)).json()["data"] == original
    assert (await api.get(path)).json()["data"]["raw_text"] == "暮色"
    assert (await api.patch(path, json=restore)).status_code == 200
    members.operate.clear()
    assert (await api.get(path + "/receipts/restore")).json()["data"]["raw_text"] == "微光"
    assert (await api.patch(path, json=restore)).status_code == 403
    newest, changed, oldest = (await api.get(path + "/history")).json()["data"]
    assert oldest == original and changed["raw_text"] == "暮色"
    assert newest["saved_by"] == "editor" and oldest["saved_by"] == "writer"
    assert newest["restored_from"] == original["id"]
    members.operate.add("project")
    assert (await api.delete(path)).status_code == 200
    assert (await api.get(draft)).status_code == 404
    assert (await api.get(path + "/receipts/restore")).json().get("data") is None
    assert (await api.post("chapters", json=body)).status_code == 201
    assert (await api.get(draft)).status_code == 404
    assert (await api.get(path + "/receipts/restore")).json().get("data") is None


async def test_recreated_project_does_not_accept_old_draft(api, members):
    members.operate.add(None)
    guide = "chapters/drafts/creation-access?project_id=project"
    previous = (await api.get(guide)).json()["data"]
    assert (await api.delete("projects/project")).status_code == 200
    created = await api.post("projects", json={"id": "project", "name": "项目", "style": "真人都市"})
    assert created.status_code == 201, created.text
    current = (await api.get(guide)).json()["data"]
    assert current and current != previous
    body = dict(project_id="project", id=str(uuid4()), index=1, title="重新开始", project_instance_id=previous)
    assert (await api.post("chapters", json=body)).status_code == 409
    assert (await api.post("chapters", json={**body, "project_instance_id": current})).status_code == 201
