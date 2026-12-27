"""通过模板和资产提示词公开接口核对使用资格。"""

from uuid import uuid4

import pytest

from app.api.identity import current_principal
from app.core.identity import Principal, TenantMembership, UserIdentity
from app.main import app
from app.core.permissions import ProjectAccess
from tests.test_asset_task_access import BODY, asset_api
from tests.test_database_baseline_business import STUDIO, baseline_client, data, image_storage


@pytest.mark.asyncio
async def test_template_selection_and_management_are_tenant_bound(baseline_client, monkeypatch):
    client, _ = baseline_client
    path = STUDIO + "/prompts"
    tenant = uuid4().hex
    body = {"name": tenant, "content": "A", "category": "video_prompt", "is_default": True}

    def switch(key, admin=True):
        principal = Principal(user=UserIdentity(user_id="same", display_name="User"),
                              membership=TenantMembership(tenant_id=key, is_tenant_admin=admin))
        monkeypatch.setitem(app.dependency_overrides, current_principal, lambda: principal)

    switch(tenant)
    first = await data(client.post(path, json=body), 201)
    item = path + "/" + first["id"]
    switch(tenant.upper() + "B")
    assert (await client.get(item)).status_code == 404
    assert (await data(client.get(path + "/summaries", params={"q": tenant})))["pagination"]["total"] == 0
    await data(client.post(path, json={**body, "content": "B"}), 201)
    switch(tenant, admin=False)
    assert (await data(client.get(item)))["is_default"]
    assert (await client.post(path, json=body)).status_code == 403
    assert (await client.patch(item, json={"content": "changed"})).status_code == 403
    assert (await client.delete(item)).status_code == 403
    assert (await data(client.get(item)))["content"] == "A"


@pytest.mark.asyncio
async def test_preview_checks_saved_and_draft_scope_without_granting_generation(asset_api):
    client, policy, _ = asset_api
    resource = {"id": "a", "project_id": "home", "name": "演员", "hair": "红发"}
    actors = STUDIO + "/entities/actor"
    await data(client.post(actors, json=resource), 201)
    slot = (await data(client.get(actors + "/a/images")))["items"][0]["id"]
    path = STUDIO + "/generation-prompts/assets"
    saved = f"{path}/actor/a/slots/{slot}/render"
    draft = path + "/draft/render"
    body = {"asset_type": "actor", "resource": resource}
    policy.level = ProjectAccess.READ
    assert "红发" in (await data(client.post(saved, json={})))["execution_prompt"]
    for actor_id in ("a", "unsaved"):
        payload = {**body, "resource": {**resource, "id": actor_id, "hair": "蓝发"}}
        preview = await data(client.post(draft, json=payload))
        assert "蓝发" in preview["execution_prompt"]
        assert "红发" not in preview["execution_prompt"]
    submit = f"{STUDIO}/generation-tasks/actors/a/slots/{slot}/tasks"
    assert (await client.post(submit, json=BODY)).status_code == 403
    policy.level = ProjectAccess.NONE
    assert (await client.post(saved, json={})).status_code == 403
    for key in ("a", "unsaved"):
        response = await client.post(draft, json={**body, "resource": {**resource, "id": key}})
        assert response.status_code == 403
    hidden = {"asset_type": "actor", "resource": {"id": "a", "name": "改名"}}
    assert (await client.post(draft, json=hidden)).status_code == 403


@pytest.mark.asyncio
async def test_draft_uses_own_storage_and_rejects_foreign_inputs(baseline_client, image_storage, monkeypatch):
    client, _ = baseline_client
    tenant = uuid4().hex
    principal = Principal(user=UserIdentity(user_id="creator", display_name="Creator"),
                          membership=TenantMembership(tenant_id=tenant, is_tenant_admin=True))
    foreign = await data(client.post(STUDIO + "/prompts", json={
        "name": tenant, "category": "actor_image", "content": "private",
    }), 201)
    monkeypatch.setitem(app.dependency_overrides, current_principal, lambda: principal)
    uploaded = await data(client.post(STUDIO + "/files/upload", files={
        "file": ("draft.png", b"draft image", "image/png"),
    }), 201)
    path = STUDIO + "/generation-prompts/assets/draft/render"
    resource = {"id": tenant, "name": "草稿", "hair": "红发"}
    body = {"asset_type": "actor", "resource": resource,
            "references": [{"file_id": uploaded["id"], "role": "identity"}]}
    preview = await data(client.post(path, json=body))
    assert preview["recommended_media"]["references"][0]["file_id"] == uploaded["id"]
    foreign_template = {**resource, "prompt_template_id": foreign["id"]}
    assert (await client.post(path, json={**body, "resource": foreign_template})).status_code == 400
    assert (await client.post(STUDIO + "/entities/actor", json=foreign_template)).status_code == 400
    actors = STUDIO + "/entities/actor"
    await data(client.post(actors, json=resource), 201)
    denied = await client.patch(actors + "/" + tenant, json={"prompt_template_id": foreign["id"]})
    assert denied.status_code == 400
    monkeypatch.delitem(app.dependency_overrides, current_principal)
    assert (await client.post(path, json=body)).status_code == 404
