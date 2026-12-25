"""从公开资产与选图接口验证真实归属、成员权限和来源。"""

import os
from uuid import uuid4

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.api.identity import current_principal
from app.api.permissions import get_permission_policy
from app.core import storage
from app.core.db import Base
from app.dependencies import get_db
from app.main import app
from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url, require_separate_mysql_database
from tests.test_file_access_api import Members, create_project, portrait_bytes, upload

pytestmark = pytest.mark.asyncio


@pytest_asyncio.fixture
async def assets(monkeypatch):
    url = "sqlite+aiosqlite:///:memory:"
    if os.getenv(TARGET_ENV):
        url = isolated_mysql_url(os.environ[TARGET_ENV])
        require_separate_mysql_database(url, allow_dispatched=True)
    engine = create_async_engine(url)
    if engine.name == "sqlite":
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
    members = Members()
    sessions = async_sessionmaker(engine)

    async def database():
        async with sessions() as session:
            yield session

    files = {}

    async def store(*, key, data, **kwargs):
        files[key] = data if isinstance(data, bytes) else data.read()

    async def download(*, key, max_bytes=None):
        return files[key][:max_bytes]

    monkeypatch.setattr(storage, "download_file", download)

    monkeypatch.setattr(storage, "upload_file", store)
    monkeypatch.setitem(app.dependency_overrides, get_db, database)
    monkeypatch.setitem(app.dependency_overrides, current_principal, members.current)
    monkeypatch.setitem(app.dependency_overrides, get_permission_policy, lambda: members)
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test/api/v1/studio/") as client:
            yield client, members
    finally:
        await engine.dispose()


@pytest.mark.parametrize("kind", ["actor", "scene", "prop", "costume", "character"])
async def test_asset_and_image_permissions_follow_parent(assets, kind):
    client, members = assets
    project = await create_project(client)
    path = f"entities/{kind}"
    original = uuid4().hex
    body = {"project_id": project, "id": original, "name": "同名"}
    created = await client.post(path, json=body)
    assert created.status_code == 201, created.text
    members.user = "other"
    for url in (path + "?project_id=" + project, path + "/" + original, path + "/" + original + "/images"):
        assert (await client.get(url)).status_code == 403
    members.read.add(project)
    assert (await client.get(path + "/" + original)).status_code == 200
    change = {"name": "修改"}
    if kind in {"actor", "character"}:
        change["expected_settings"] = {"name": body["name"]}
    assert (await client.patch(path + "/" + original, json=change)).status_code == 403
    assert (await client.post(path + "/" + original + "/images", json={})).status_code == 403
    assert (await client.delete(path + "/" + original)).status_code == 403
    members.operate.add(project)
    assert (await client.patch(path + "/" + original, json=change)).status_code == 200
    members.tenant = uuid4().hex
    assert (await client.get(path + "/" + original)).status_code == 404


@pytest.mark.parametrize("kind", ["actor", "scene", "prop", "costume"])
async def test_shared_names_and_management_are_per_tenant(assets, kind):
    client, members = assets
    path = f"entities/{kind}"
    tenant = uuid4().hex + "a"
    for current in (tenant, tenant.upper()):
        key = uuid4().hex
        members.tenant = current
        members.user = "owner"
        response = await client.post(path, json={"id": key, "name": "同名"})
        assert response.status_code == 201, response.text
        assert (await client.post(path, json={"id": key + "2", "name": "同名"})).status_code == 409
        members.user = "member"
        assert [row["id"] for row in (await client.get(path)).json()["data"]["items"]] == [key]
        assert (await client.patch(path + "/" + key, json={"name": "修改"})).status_code == 403


async def test_file_only_selection_cannot_turn_private_source_into_library_or_other_project(assets):
    client, members = assets
    source, target = await create_project(client), await create_project(client)
    path = "entities/actor/"
    src, dst, lib = (uuid4().hex for _ in range(3))
    for key, project in ((src, source), (dst, target), (lib, None)):
        result = await client.post("entities/actor", json={"id": key, "project_id": project, "name": "同名"})
        assert result.status_code == 201, result.text
    file_id = (await upload(client, content=portrait_bytes())).json()["data"]["id"]
    attached = await client.post(path + src + "/images", json={"file_id": file_id})
    assert attached.status_code == 201, attached.text
    raw = {"file_id": file_id, "role": "identity"}
    assert (await client.post(path + lib + "/images", json={"file_id": file_id})).status_code == 403
    assert (await client.post(path + dst + "/images", json={"file_id": file_id})).status_code == 403
    for ref in (raw, {**raw, "source_kind": "actor", "source_id": src, "source_image_id": attached.json()["data"]["id"]}):
        assert (await client.patch(path + dst, json={"expected_references": [], "references": [ref]})).status_code in (400, 403)
    assert (await client.get(path + dst)).json()["data"]["references"] == []
    shared = (await upload(client, content=portrait_bytes())).json()["data"]["id"]
    image = await client.post(path + lib + "/images", json={"file_id": shared})
    assert image.status_code == 201
    # 库档案照可供项目参考，不能用裸编号代替独立导入。
    assert (await client.post(path + dst + "/images", json={"file_id": shared})).status_code == 403
    slot = await client.post(path + dst + "/images", json={"view_angle": "FRONT"})
    bind = path + dst + "/images/" + str(slot.json()["data"]["id"])
    assert (await client.patch(bind, json={"file_id": shared})).status_code == 403
    members.user = "member"
    members.operate.add(target)
    legal = {"file_id": shared, "role": "identity", "source_kind": "actor", "source_id": lib,
             "source_image_id": image.json()["data"]["id"]}
    assert (await client.patch(path + dst, json={"expected_references": [], "references": [legal]})).status_code == 200
    links = (await client.get("project-assets/actor")).json()["data"]
    assert links["pagination"]["total"] == 1
    assert links["items"][0]["project_id"] == target
    assert (await client.patch(path + dst, json={"expected_references": [legal], "references": [{**legal, "source_id": src, "source_image_id": attached.json()["data"]["id"]}]})).status_code == 400
    assert (await client.patch(path + dst, json={"expected_references": [legal], "references": [raw]})).status_code == 404
    assert (await client.get(path + dst)).json()["data"]["references"][0]["file_id"] == shared
