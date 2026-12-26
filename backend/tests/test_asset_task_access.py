"""通过图片受理、原请求重放和任务轮询核实真实资产归属。"""

import pytest
import pytest_asyncio
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.api.permissions import get_permission_policy
from app.core.db import Base
from app.core.permissions import ProjectAccess, ProjectPermissionPolicy
from app.models.llm import Model, Provider
from tests.one_shot_cutover import cutover_client


class ProjectGrant(ProjectPermissionPolicy):
    level = ProjectAccess.OPERATE

    async def access_for(self, principal, project_id):
        return self.level if project_id == "home" else ProjectAccess.NONE


@pytest_asyncio.fixture
async def asset_api(tmp_path, monkeypatch):
    engine = create_async_engine(f'sqlite+aiosqlite:///{tmp_path / "assets.db"}')
    try:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        sessions = async_sessionmaker(engine, expire_on_commit=False)
        async with sessions.begin() as db:
            db.add(Provider(tenant_id="default", id="provider", provider_key="openai", name="Images",
                            api_key="stub", base_url="https://images.invalid"))
            await db.flush()
            db.add(Model(id="model", name="gpt-image-1", category="image", provider_id="provider"))
        async with cutover_client(sessions, monkeypatch, include_app=True) as (client, app):
            created = await client.post("/api/v1/studio/projects", json={"id": "home", "name": "家", "style": "真人都市"})
            assert created.status_code == 201, created.text
            policy = ProjectGrant()
            app.dependency_overrides[get_permission_policy] = lambda: policy
            yield client, policy, sessions
    finally:
        await engine.dispose()


BODY = {"model_id": "model", "execution_prompt": "室内",
        "operation_input": {"kind": "image_generation", "size": "1024x1024"}}
KEY = {"Idempotency-Key": "first"}


async def image_path(client, kind, project_id):
    url = f"/api/v1/studio/entities/{kind}"
    created = await client.post(url, json={"id": "asset", "name": "对象", "project_id": project_id})
    assert created.status_code == 201, created.text
    images = await client.get(f"{url}/asset/images")
    slot = images.json()["data"]["items"][0]["id"]
    route = "actors" if kind == "actor" else f"assets/{kind}"
    return f"/api/v1/studio/generation-tasks/{route}/asset/slots/{slot}/tasks"


@pytest.mark.asyncio
@pytest.mark.parametrize("kind", ["scene", "prop", "costume"])
async def test_slot_without_navigation_uses_actual_project(asset_api, kind):
    client, policy, _ = asset_api
    path = await image_path(client, kind, "home")
    accepted = await client.post(path, json=BODY, headers=KEY)
    assert accepted.status_code == 201, accepted.text
    task_id = accepted.json()["data"]["task_id"]
    tasks = await client.get("/api/v1/film/tasks", params={"project_id": "home"})
    assert [row["task_id"] for row in tasks.json()["data"]["items"]] == [task_id]
    status = f"/api/v1/film/tasks/{task_id}/status"
    policy.level = ProjectAccess.READ
    assert (await client.get(status)).status_code == 200
    assert (await client.post(path, json=BODY, headers=KEY)).status_code == 403
    policy.level = ProjectAccess.NONE
    assert (await client.get(status)).status_code == 404


@pytest.mark.asyncio
async def test_old_task_recovers_actual_parent_or_remains_admin_read_only(asset_api):
    from app.api.identity import current_principal
    from app.core.identity import SingleUserIdentityProvider, TenantMembership
    from app.models.task import Task

    client, policy, sessions = asset_api
    path = await image_path(client, "prop", "home")
    accepted = await client.post(path, json=BODY, headers=KEY)
    task_id = accepted.json()["data"]["task_id"]
    status = f"/api/v1/film/tasks/{task_id}/status"
    # 合成早期导航遗漏项目、仍保有真实槽位及父资产的任务。
    async with sessions.begin() as db:
        task = await db.get(Task, task_id)
        task.project_id = None
        task.is_legacy = True
    admin = await SingleUserIdentityProvider().current()
    member = admin.model_copy(update={"membership": TenantMembership(tenant_id="default", is_tenant_admin=False)})
    overrides = client._transport.app.dependency_overrides
    overrides[current_principal] = lambda: member
    policy.level = ProjectAccess.NONE
    assert (await client.get(status)).status_code == 404
    policy.level = ProjectAccess.OPERATE
    assert (await client.get(status)).status_code == 200
    async with sessions.begin() as db:
        task = await db.get(Task, task_id)
        task.input_snapshot = {**task.input_snapshot, "target_parent_id": "missing"}
    assert (await client.get(status)).status_code == 404
    overrides[current_principal] = lambda: admin
    assert (await client.get(status)).status_code == 200
    assert (await client.post(path, json=BODY, headers=KEY)).status_code == 409

    import asyncio
    import httpx
    from app.task_worker import TaskWorker

    received = []

    def provider(request):
        received.append(request)
        return httpx.Response(500)

    async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as provider_client:
        worker = TaskWorker(sessions, client=provider_client)
        try:
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
        finally:
            worker.text_pool.shutdown(wait=True)
    assert not received
    assert (await client.get(status)).json()["data"]["status"] == "failed"
    other = admin.model_copy(update={"membership": TenantMembership(tenant_id="other", is_tenant_admin=True)})
    overrides[current_principal] = lambda: other
    assert (await client.get(status)).status_code == 404


@pytest.mark.asyncio
@pytest.mark.parametrize("change", ["wrong_project", "deleted"])
async def test_missing_or_contradictory_target_never_becomes_library_task(asset_api, change):
    from app.models.studio import SceneImage
    from app.models.task import Task

    client, _, sessions = asset_api
    path = await image_path(client, "scene", "home")
    accepted = await client.post(path, json=BODY, headers=KEY)
    task_id = accepted.json()["data"]["task_id"]
    async with sessions.begin() as db:
        task = await db.get(Task, task_id)
        if change == "wrong_project":
            task.project_id = "elsewhere"
        else:
            await db.delete(await db.get(SceneImage, int(task.target_id)))
    assert (await client.get(f"/api/v1/film/tasks/{task_id}/status")).status_code == 404
    assert (await client.post(path, json=BODY, headers=KEY)).status_code == (409 if change == "wrong_project" else 404)


@pytest.mark.asyncio
async def test_center_hides_restricted_items_before_pagination(asset_api):
    client, policy, _ = asset_api
    path = await image_path(client, "prop", "home")
    accepted = await client.post(path, json=BODY, headers=KEY)
    task_id = accepted.json()["data"]["task_id"]
    center = "/api/v1/film/tasks"
    policy.level = ProjectAccess.NONE
    assert (await client.get(center, params={"limit": 1})).json()["data"] == {"items": [], "next_cursor": None}
    policy.level = ProjectAccess.READ
    item, = (await client.get(center)).json()["data"]["items"]
    assert item["task_id"] == task_id
    assert item["source"]["project_id"] == "home"


@pytest.mark.asyncio
async def test_shared_progress_keeps_original_request_and_events_private(asset_api):
    from app.api.identity import current_principal
    from app.core.identity import Principal, UserIdentity, TenantMembership

    client, policy, _ = asset_api
    path = await image_path(client, "prop", "home")
    task = (await client.post(path, json=BODY, headers=KEY)).json()["data"]["task_id"]
    center = "/api/v1/film/tasks"
    detail = f"{center}/{task}"
    overrides = client._transport.app.dependency_overrides
    overrides[current_principal] = lambda: Principal(
        user=UserIdentity(user_id="reader", display_name="Reader"),
        membership=TenantMembership(tenant_id="default", is_tenant_admin=False),
    )
    policy.level = ProjectAccess.READ
    item, = (await client.get(center)).json()["data"]["items"]
    assert item["task_id"] == task and item["status"] == "queued"
    assert (await client.get(detail + "/status")).status_code == 200
    assert (await client.get(detail + "/events")).status_code == 404
    detail_body = (await client.get(detail + "/result")).json()["data"]
    assert detail_body["initiator_user_id"] == "admin"
    assert detail_body["operation_source"] == "user"
    assert detail_body["decision_user_id"] is None
    assert not any(detail_body[key] for key in ("result", "metadata", "error", "outputs", "generation_delivery"))
    assert "室内" not in str(detail_body)
    policy.level = ProjectAccess.NONE
    assert (await client.get(detail + "/result")).status_code == 404


@pytest.mark.asyncio
async def test_restricted_slot_cannot_probe_original_parameters(asset_api):
    client, policy, _ = asset_api
    path = await image_path(client, "actor", "home")
    slot = path.split("/")[-2]
    url = f"/api/v1/film/tasks/asset-images/actor/asset/{slot}/parameters"
    assert (await client.get(url)).status_code == 200
    policy.level = ProjectAccess.NONE
    assert (await client.get(url)).status_code == 404


@pytest.mark.asyncio
async def test_project_removal_retires_legacy_slot_without_navigation(asset_api):
    from app.models.task import Task

    client, _, sessions = asset_api
    path = await image_path(client, "prop", "home")
    accepted = await client.post(path, json=BODY, headers=KEY)
    task_id = accepted.json()["data"]["task_id"]
    async with sessions.begin() as db:
        task = await db.get(Task, task_id)
        task.project_id = None
        task.is_legacy = True
    assert (await client.delete("/api/v1/studio/projects/home")).is_success
    client._transport.app.dependency_overrides.pop(get_permission_policy)
    created = await client.post("/api/v1/studio/projects", json={"id": "home", "name": "家", "style": "真人都市"})
    assert created.status_code == 201
    from app.api.identity import current_principal
    from app.core.identity import SingleUserIdentityProvider, TenantMembership
    admin = await SingleUserIdentityProvider().current()
    member = admin.model_copy(update={"membership": TenantMembership(tenant_id="default", is_tenant_admin=False)})
    client._transport.app.dependency_overrides[current_principal] = lambda: member
    client._transport.app.dependency_overrides[get_permission_policy] = ProjectGrant
    assert (await client.get(f"/api/v1/film/tasks/{task_id}/status")).status_code == 404


@pytest.mark.asyncio
async def test_look_generation_needs_original_character_and_execution_access(asset_api):
    from uuid import uuid4

    client, policy, _ = asset_api
    path = "/api/v1/studio/entities/character"
    for role in ("one", "two"):
        created = await client.post(path, json={"project_id": "home", "name": role, "id": role})
        assert created.status_code == 201, created.text
    looks = path + "/one/looks"
    body = {"request_id": str(uuid4()), "name": "雨夜"}
    prepared = await client.post(looks + "/prepare", json=body)
    assert prepared.status_code == 200, prepared.text
    target = prepared.json()["data"]["id"]
    assert (await client.post(looks + "/prepare", json=body)).json()["data"]["id"] == target
    route = f"{looks}/{target}/tasks"
    request = {"request_id": str(uuid4()), "view_angle": "LEFT", "model_id": "model"}
    assert (await client.post(route.replace("/one/", "/two/"), json=request)).status_code == 404
    assert (await client.post(route, json={**request, "view_angle": "bad"})).status_code == 422
    actor_path = "/api/v1/studio/entities/actor"
    for actor_id, project_id in (("performer", "home"), ("library", None)):
        created = await client.post(actor_path, json={"project_id": project_id, "id": actor_id, "name": actor_id})
        assert created.status_code == 201, created.text
    for invalid in ("library", "missing"):
        assert (await client.post(route, json={**request, "actual_actor_id": invalid})).status_code == 422
    request["actual_actor_id"] = "performer"
    accepted = await client.post(route, json=request)
    assert accepted.status_code == 200, accepted.text
    task_id = accepted.json()["data"]["task_id"]
    assert (await client.post(route, json=request)).json()["data"]["task_id"] == task_id
    assert (await client.post(route, json={**request, "view_angle": "TOP"})).status_code == 409
    assert (await client.get(looks)).json()["data"] == []
    current = (await client.get(looks + "?include_pending=true")).json()["data"]
    assert len(current) == 1 and current[0]["tasks"][0]["task_id"] == task_id
    assert current[0]["tasks"][0]["generation"]["actual_actor"]["id"] == "performer"
    status = f"/api/v1/film/tasks/{task_id}/status"
    policy.level = ProjectAccess.READ
    assert (await client.get(status)).status_code == 200
    assert (await client.post(route, json=request)).status_code == 403
    policy.level = ProjectAccess.NONE
    assert (await client.get(status)).status_code == 404


@pytest.mark.asyncio
async def test_actor_slot_cannot_create_new_appearance_task(asset_api):
    client, policy, _ = asset_api
    path = await image_path(client, "actor", "home")
    for headers in ({}, KEY, KEY):
        response = await client.post(path, json=BODY, headers=headers)
        assert response.status_code == 409, response.text
        assert "直接补图" in response.text
    assert (await client.get("/api/v1/film/tasks")).json()["data"]["items"] == []
    policy.level = ProjectAccess.READ
    assert (await client.post(path, json=BODY, headers=KEY)).status_code == 403
