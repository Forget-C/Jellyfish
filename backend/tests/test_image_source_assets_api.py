"""通过 HTTP 验证图片来源对象的权限与复制隔离。"""
import pytest
from tests.test_project_cover_api import PNG
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from tests.support.actor_photos import actor_photos
from app.api.permissions import get_permission_policy
from app.core.identity import SingleUserIdentityProvider
from app.core.tenant_access import TenantAccess
from app.core.db import Base
from app.core import storage
from app.dependencies import get_db
from app.main import app


@pytest.fixture
def image_storage(monkeypatch):
    files = {}
    async def upload(*, key, data, **_):
        files[key] = data if isinstance(data, bytes) else data.read()
    async def download(*, key, max_bytes=None):
        return files[key][:max_bytes]
    async def info(*, key):
        return storage.StoredFileInfo(key=key, url=f"http://test/{key}", size=len(files[key]))
    monkeypatch.setattr(storage, "upload_file", upload)
    monkeypatch.setattr(storage, "download_file", download)
    monkeypatch.setattr(storage, "get_file_info", info)


@pytest_asyncio.fixture
async def client_db(monkeypatch, image_storage):
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    policy = get_permission_policy()
    monkeypatch.setitem(app.dependency_overrides, get_permission_policy, lambda: policy)
    identities = SingleUserIdentityProvider()
    sessions = TenantAccess(await identities.current(), engine, policy=policy, identity_provider=identities).session
    from app.models.studio import Actor
    async with sessions() as db:
        db.add(Actor(id="converted", name="转化演员", origin="project", source_kind="character", source_id="role"))
        await db.commit()
    async def database():
        async with sessions() as db:
            try:
                yield db
                await db.commit()
            except Exception:
                await db.rollback()
                raise
    previous = app.dependency_overrides.get(get_db)
    app.dependency_overrides[get_db] = database
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as http:
            yield http, sessions
    finally:
        if previous is None:
            app.dependency_overrides.pop(get_db, None)
        else:
            app.dependency_overrides[get_db] = previous
        await engine.dispose()


@pytest.fixture
def client(client_db):
    return client_db[0]


@pytest.mark.asyncio
@pytest.mark.parametrize("kind", ["actor", "scene", "prop", "costume"])
async def test_upload_locked_details_and_default_order(client, kind):
    uploaded = await client.post("/api/v1/studio/files/upload", files={"file": ("image.png", PNG, "image/png")})
    file_id = uploaded.json()["data"]["id"]
    body = {"id": "upload", "name": "上传对象", "images": [{"file_id": file_id, "view_angle": angle} for angle in ["LEFT", "FRONT", "LEFT"]]}
    response = await client.post(f"/api/v1/studio/entities/{kind}/image-source", json=body)
    assert response.status_code == 201, response.text
    data = response.json()["data"]
    assert data["origin"] == "upload" and data["description"] == ""
    assert data["created_at"]
    assert (await client.get(f"/api/v1/studio/entities/{kind}/upload")).json()["data"]["created_at"] == data["created_at"]
    listed = (await client.get(f"/api/v1/studio/entities/{kind}")).json()["data"]["items"]
    assert next(item for item in listed if item["id"] == "upload")["created_at"] == data["created_at"]
    assert data["style"] is None and data["visual_style"] is None
    assert (await client.post(f"/api/v1/studio/entities/{kind}/image-source", json=body)).json()["data"]["id"] == "upload"
    assert (await client.patch(f"/api/v1/studio/entities/{kind}/upload", json={"supplementary_info": "禁止"})).status_code == 403
    assert (await client.patch(f"/api/v1/studio/entities/{kind}/upload", json={"name": "未确认改名"})).status_code == 403
    images = (await client.get(f"/api/v1/studio/entities/{kind}/upload/images")).json()["data"]["items"]
    assert [image["is_primary"] for image in images] == [True, False, False]
    assert [image["is_view_default"] for image in images] == [True, True, False]


@pytest.mark.asyncio
@pytest.mark.parametrize("kind", ["actor", "scene", "prop", "costume"])
async def test_uploaded_details_open_once_and_participate_in_generation(client, kind):
    uploaded = await client.post("/api/v1/studio/files/upload", files={"file": ("image.png", PNG, "image/png")})
    file_id = uploaded.json()["data"]["id"]
    path = f"/api/v1/studio/entities/{kind}"
    created = await client.post(path + "/image-source", json={"id": "editable-upload", "name": "图片对象", "images": [{"file_id": file_id, "view_angle": "FRONT"}]})
    assert created.status_code == 201, created.text
    identity = path + "/editable-upload"
    assert (await client.patch(identity, json={"supplementary_info": "未确认"})).status_code == 403
    rejected = await client.patch(identity, json={**({"expected_references": []} if kind == "actor" else {}), "details_editable": True, "references": [{"file_id": "missing", "role": "design"}]})
    assert rejected.status_code in {400, 404, 422}
    assert (await client.get(identity)).json()["data"]["details_editable"] is False
    fields = {"details_editable": True, "name": "开放对象", "supplementary_info": "保持窗边自然光", "style": "国漫", "visual_style": "动漫"}
    if kind == "actor":
        fields["expected_settings"] = {key: created.json()["data"][key] for key in fields if key != "details_editable"}
    opened = await client.patch(identity, json=fields)
    assert opened.status_code == 200, opened.text
    saved = (await client.get(identity)).json()["data"]
    assert saved["details_editable"] is True and saved["origin"] == "upload"
    assert saved["supplementary_info"] == fields["supplementary_info"]
    assert saved["style"] == "国漫" and saved["visual_style"] == "动漫"
    listed = (await client.get(path, params={"style": "国漫"})).json()["data"]["items"]
    assert any(item["id"] == "editable-upload" and item["details_editable"] for item in listed)
    images = (await client.get(identity + "/images")).json()["data"]["items"]
    rendered = await client.post(f"/api/v1/studio/generation-prompts/assets/{kind}/editable-upload/slots/{images[0]['id']}/render", json={"references": [{"file_id": file_id, "role": "design"}]})
    assert rendered.status_code == 200, rendered.text
    assert fields["supplementary_info"] in rendered.json()["data"]["execution_prompt"]
    later = {"supplementary_info": "后续修改"}
    if kind == "actor":
        later["expected_settings"] = {"supplementary_info": saved["supplementary_info"]}
    assert (await client.patch(identity, json=later)).status_code == 200
    assert (await client.patch(identity, json={"details_editable": False})).status_code == 422


@pytest.mark.asyncio
async def test_opening_uploaded_details_retains_unspecified_style(client):
    uploaded = await client.post("/api/v1/studio/files/upload", files={"file": ("image.png", PNG, "image/png")})
    file_id = uploaded.json()["data"]["id"]
    path = "/api/v1/studio/entities/actor"
    created = await client.post(path + "/image-source", json={
        "id": "uploaded", "name": "图片演员", "images": [{"file_id": file_id, "view_angle": "FRONT"}],
    })
    assert created.status_code == 201, created.text
    opened = await client.patch(path + "/uploaded", json={"details_editable": True, "age_appearance": "30岁", "expected_settings": {"age_appearance": None}})
    assert opened.status_code == 200, opened.text

    saved = (await client.get(path + "/uploaded")).json()["data"]
    assert saved["style"] is None and saved["visual_style"] is None
    listed = (await client.get(path, params={"style": "真人都市"})).json()["data"]["items"]
    assert all(item["id"] != "uploaded" for item in listed)
    preview = await client.post("/api/v1/studio/generation-prompts/assets/draft/render", json={
        "asset_type": "actor", "view_angle": "LEFT",
        "resource": {"id": "uploaded", "name": "图片演员", "age_appearance": "30岁"},
    })
    assert preview.status_code == 200, preview.text
    assert preview.json()["data"]["variables_snapshot"]["style"] == ""


@pytest.mark.asyncio
@pytest.mark.parametrize("field", ["style", "visual_style"])
async def test_manually_created_asset_keeps_required_style(client, field):
    path = "/api/v1/studio/entities/actor"
    body = {"id": "manual", "name": "设定演员", "style": "国漫", "visual_style": "动漫"}
    assert (await client.post(path, json={**body, field: None})).status_code == 422
    assert (await client.post(path, json=body)).status_code == 201
    assert (await client.patch(path + "/manual", json={field: None})).status_code == 422
    saved = (await client.get(path + "/manual")).json()["data"]
    assert saved[field] == body[field]


@pytest.mark.asyncio
@pytest.mark.parametrize("kind", ["actor", "character", "scene", "prop", "costume"])
async def test_import_and_publish_copy_only_images(client_db, kind, monkeypatch):
    client, sessions = client_db
    source_kind = "actor" if kind == "character" else kind
    assert (await client.post("/api/v1/studio/projects", json={"id": "p", "name": "项目", "style": "真人都市"})).status_code == 201
    uploaded = await client.post("/api/v1/studio/files/upload", files={"file": ("image.png", PNG, "image/png")})
    file_id = uploaded.json()["data"]["id"]
    assert (await client.post(f"/api/v1/studio/entities/{source_kind}", json={"id": "source", "name": "来源", "supplementary_info": "不复制的设定"})).status_code == 201
    assert (await client.post(f"/api/v1/studio/entities/{source_kind}/source/images", json={"file_id": file_id, "view_angle": "LEFT"})).status_code == 201
    body = {"id": "target", "name": "项目副本", "source_id": "source", "project_id": "p"}
    if kind == "actor":
        body["expected_profile_images"] = await actor_photos(client, "/api/v1/studio/entities/actor/source")
    response = await client.post(f"/api/v1/studio/entities/{kind}/image-source", json=body)
    if kind == "character":
        assert response.status_code == 409
        assert (await client.get("/api/v1/studio/entities/character/target")).status_code == 404
        # 仅供 SQLite 回归覆盖历史角色入库，停写后不再经导入创建角色。
        from hashlib import sha256
        from app.models.studio import Character, CharacterImage, FileItem
        async with sessions() as db:
            (await db.get(FileItem, file_id)).content_hash = sha256(PNG).hexdigest()
            db.add(Character(id="target", project_id="p", name="历史角色", origin="library"))
            await db.flush()
            db.add(CharacterImage(character_id="target", file_id=file_id, view_angle="LEFT",
                                  is_primary=True, is_view_default=True))
            await db.commit()
        images = (await client.get("/api/v1/studio/entities/character/target/images")).json()["data"]["items"]
    else:
        assert response.status_code == 201, response.text
        assert response.json()["data"]["origin"] == "library"
        assert response.json()["data"]["created_at"]
        listed = (await client.get(f"/api/v1/studio/entities/{kind}", params={"project_id": "p"})).json()["data"]["items"]
        assert next(item for item in listed if item["id"] == "target")["created_at"] == response.json()["data"]["created_at"]
        assert response.json()["data"]["description"] == ""
        assert (await client.post(f"/api/v1/studio/entities/{kind}/image-source", json=body)).json()["data"]["id"] == "target"
        images = (await client.get(f"/api/v1/studio/entities/{kind}/target/images")).json()["data"]["items"]
        assert len(images) == 1 and images[0]["file_id"] != file_id
    assert images[0]["view_angle"] == "LEFT" and images[0]["is_view_default"] and images[0]["is_primary"]
    if kind in {"actor", "character"}:
        target = f"/api/v1/studio/entities/{kind}/target"
        old_name = (await client.get(target)).json()["data"]["name"]
        rename = {"name": "新项目名", "expected_settings": {"name": old_name}}
        assert (await client.patch(target, json={"name": "缺少原值"})).status_code == 422
        assert (await client.patch(target, json=rename)).status_code == 200
        assert (await client.patch(target, json=rename)).status_code == 409
        style = await client.patch(target, json={"style": "国漫", "expected_settings": {"style": None}})
        assert style.status_code == (200 if kind == "actor" else 403), style.text
        assert (await client.get(target)).json()["data"]["name"] == "新项目名"
    publish = f"/api/v1/studio/entities/{kind}/target/publish-to-library"
    reviewed = {}
    if kind in {"character", "actor"}:
        reviewed = {"expected_profile_images": [
            {k: image[k] for k in ("id", "file_id", "view_angle", "is_primary", "is_view_default")}
            for image in images
        ]}
        if kind == "character":
            for payload in ({}, {"expected_profile_images": None}, {"expected_profile_images": []}, reviewed):
                assert (await client.post(publish, json=payload)).status_code == 409
            assert not (await client.get(target)).json()["data"]["library_copy_id"]
            assert (await client.get(target + "/images")).json()["data"]["items"] == images
            return
        for damaged, status in ((b"short", 409), (bytes(len(PNG)), 422)):
            async def corrupt(*, key, max_bytes=None):
                return damaged
            with monkeypatch.context() as patch:
                patch.setattr(storage, "download_file", corrupt)
                response = await client.post(publish, json=reviewed)
                assert response.status_code == status, response.text
            assert not (await client.get(target)).json()["data"]["library_copy_id"]
    published = await client.post(publish, json={"name": "转化副本", **reviewed})
    assert published.status_code == 201, published.text
    library = published.json()["data"]
    assert library["origin"] == "project" and library["description"] == ""
    assert library["source_kind"] == kind and library["source_id"] == "target"
    replay = await client.post(f"/api/v1/studio/entities/{kind}/target/publish-to-library", json={"name": "转化副本"})
    assert replay.status_code == 201 and replay.json()["data"]["id"] == library["id"]
    library_images = (await client.get(f"/api/v1/studio/entities/{source_kind}/{library['id']}/images")).json()["data"]["items"]
    assert library_images[0]["file_id"] not in {file_id, images[0]["file_id"]}
    assert (await client.get(f"/api/v1/studio/files/{library_images[0]['file_id']}/download")).content == PNG
    assert (await client.post(f"/api/v1/studio/entities/{source_kind}/{library['id']}/images", json={"file_id": images[0]["file_id"], "view_angle": "BACK"})).status_code == 403
    assert (await client.post(f"/api/v1/studio/entities/{source_kind}/{library['id']}/images", json={"file_id": library_images[0]["file_id"], "view_angle": "BACK"})).status_code == 201
    if kind == "actor":
        assert library["style"] is None
        assert (await client.get(target)).json()["data"]["style"] == "国漫"
    else:
        assert (await client.patch(f"/api/v1/studio/entities/{kind}/target", json={"supplementary_info": "禁止"})).status_code == 403
    path = f"/api/v1/studio/entities/{source_kind}/{library['id']}"
    params = {}
    if source_kind == "actor":
        assert (await client.delete(path)).status_code == 409
        params = {"review": (await client.get(path + "/removal")).json()["data"]["review"]}
    assert (await client.delete(path, params=params)).status_code == 200
    assert (await client.get(f"/api/v1/studio/entities/{kind}/target")).json()["data"]["library_copy_id"] is None
    assert (await client.post(f"/api/v1/studio/entities/{kind}/target/publish-to-library", json={"name": "再次入库", **reviewed})).status_code == 201


@pytest.mark.asyncio
async def test_image_source_generation_requires_reference_and_keeps_style_temporary(client):
    uploaded = await client.post("/api/v1/studio/files/upload", files={"file": ("image.png", PNG, "image/png")})
    file_id = uploaded.json()["data"]["id"]
    assert (await client.post("/api/v1/studio/entities/actor/image-source", json={"id": "uploaded", "name": "图片演员", "images": [{"file_id": file_id, "view_angle": "FRONT"}]})).status_code == 201
    slot = (await client.post("/api/v1/studio/entities/actor/uploaded/images", json={"view_angle": "LEFT"})).json()["data"]["id"]
    path = f"/api/v1/studio/generation-prompts/assets/actor/uploaded/slots/{slot}/render"
    preview = await client.post(path, json={"visual_style": "动漫", "style": "国漫"})
    assert preview.status_code == 200, preview.text
    assert preview.json()["data"]["variables_snapshot"]["style"] == "国漫"
    assert preview.json()["data"]["recommended_media"]["references"][0]["file_id"] == file_id
    assert (await client.post(path, json={"references": []})).status_code == 422
    draft = await client.post("/api/v1/studio/generation-prompts/assets/draft/render", json={"asset_type": "actor", "view_angle": "LEFT", "resource": {"id": "uploaded", "name": "预览改名", "supplementary_info": "不能注入的基础信息"}, "style": "国漫", "visual_style": "动漫"})
    assert draft.status_code == 200, draft.text
    assert "不能注入" not in draft.json()["data"]["execution_prompt"]
    assert draft.json()["data"]["variables_snapshot"]["name"] == "预览改名"
    saved = (await client.get("/api/v1/studio/entities/actor/uploaded")).json()["data"]
    assert saved["description"] == "" and saved["style"] is None and saved["name"] == "图片演员"


@pytest.mark.asyncio
async def test_invalid_upload_and_request_conflict(client):
    path = "/api/v1/studio/entities/actor/image-source"
    assert (await client.post(path, json={"id": "x", "name": "x", "images": []})).status_code == 422
    assert (await client.post(path, json={"id": "x", "name": " ", "images": [{"file_id": "missing", "view_angle": "FRONT"}]})).status_code == 422
    assert (await client.post(path, json={"id": "x", "name": "x", "images": [{"file_id": "missing", "view_angle": "RIGHT"}]})).status_code == 422
    assert (await client.post(path, json={"id": "x", "name": "x", "images": [{"file_id": "missing", "view_angle": "FRONT"}]})).status_code == 404


@pytest.mark.asyncio
async def test_deleted_role_is_not_an_accessible_source(client):
    actor = (await client.get("/api/v1/studio/entities/actor/converted")).json()["data"]
    assert actor["source_kind"] == "character"
    assert actor["source_character_id"] is None
    assert actor["source_id"] is None


@pytest.mark.asyncio
async def test_role_conversion_permissions_and_generation(client, client_db):
    from app.models.studio import Character
    response = await client.post("/api/v1/studio/projects", json={"id": "p", "name": "原项目", "style": "真人都市"})
    assert response.status_code == 201
    async with client_db[1]() as db:
        db.add(Character(id="role", project_id="p", name="原角色", library_copy_id="converted"))
        await db.commit()
    assert (await client.get("/api/v1/studio/entities/actor/converted")).json()["data"]["origin"] == "project"
    listed = (await client.get("/api/v1/studio/entities/actor", params={"source": "role_conversion"})).json()["data"]["items"]
    assert [item["id"] for item in listed] == ["converted"]
    assert listed[0]["source_character_id"] == "role"
    assert (await client.patch("/api/v1/studio/entities/actor/converted", json={"name": "不能改"})).status_code == 403
    assert (await client.post("/api/v1/studio/entities/actor/converted/images", json={"view_angle": "FRONT"})).status_code == 201
    uploaded = await client.post("/api/v1/studio/files/upload", files={"file": ("actor.png", PNG, "image/png")})
    file_id = uploaded.json()["data"]["id"]
    image = await client.post("/api/v1/studio/entities/actor/converted/images", json={"file_id": file_id, "view_angle": "FRONT", "is_primary": True})
    path = f"/api/v1/studio/generation-prompts/assets/actor/converted/slots/{image.json()['data']['id']}/render"
    rendered = await client.post(path, json={"visual_style": "动漫", "style": "国漫"})
    assert rendered.status_code == 200, rendered.text
    defaults = await client.post(path, json={})
    assert defaults.status_code == 200, defaults.text
    assert defaults.json()["data"]["variables_snapshot"]["style"] == "真人都市"
    assert defaults.json()["data"]["variables_snapshot"]["visual_style"] == "现实"
    assert (await client.post(path, json={"references": []})).status_code == 422
    opened = await client.patch("/api/v1/studio/entities/actor/converted", json={"details_editable": True, "age_appearance": "30岁", "expected_settings": {"age_appearance": None}})
    assert opened.status_code == 200, opened.text
    assert opened.json()["data"]["details_editable"] is True
    assert opened.json()["data"]["source_character_id"] == "role"
    rendered = await client.post(path, json={"references": [{"file_id": file_id, "role": "identity"}]})
    assert rendered.status_code == 200, rendered.text
    assert "30岁" in rendered.json()["data"]["execution_prompt"]
    assert (await client.patch("/api/v1/studio/entities/actor/converted", json={"age_appearance": "35岁", "expected_settings": {"age_appearance": "30岁"}})).status_code == 200
    assert (await client.patch("/api/v1/studio/entities/actor/converted", json={"details_editable": False})).status_code == 422


@pytest.mark.asyncio
async def test_copy_failure_rolls_back_and_retry_keeps_identity(client, monkeypatch):
    assert (await client.post("/api/v1/studio/projects", json={"id": "copy-project", "name": "复制项目", "style": "真人都市"})).status_code == 201
    file_id = (await client.post("/api/v1/studio/files/upload", files={"file": ("image.png", PNG, "image/png")})).json()["data"]["id"]
    await client.post("/api/v1/studio/entities/actor", json={"id": "source", "name": "来源"})
    await client.post("/api/v1/studio/entities/actor/source/images", json={"file_id": file_id})
    original = storage.upload_file
    async def unavailable(**_kwargs):
        raise RuntimeError("isolated storage failure")
    monkeypatch.setattr(storage, "upload_file", unavailable)
    body = {"id": "copy", "name": "副本", "project_id": "copy-project", "source_id": "source"}
    body["expected_profile_images"] = await actor_photos(client, "/api/v1/studio/entities/actor/source")
    with pytest.raises(RuntimeError, match="isolated storage failure"):
        await client.post("/api/v1/studio/entities/actor/image-source", json=body)
    assert (await client.get("/api/v1/studio/entities/actor/copy")).status_code == 404
    monkeypatch.setattr(storage, "upload_file", original)
    assert (await client.post("/api/v1/studio/entities/ACTOR/image-source", json=body)).status_code == 201
    path = "/api/v1/studio/entities/actor/source"
    review = (await client.get(path + "/removal")).json()["data"]["review"]
    assert (await client.delete(path, params={"review": review})).status_code == 200
    assert (await client.post("/api/v1/studio/entities/actor/image-source", json=body)).json()["data"]["id"] == "copy"
    assert (await client.post("/api/v1/studio/entities/actor/image-source", json={**body, "name": "不同请求"})).status_code == 409


@pytest.mark.asyncio
async def test_mysql_concurrent_same_upload_request_returns_one_object(image_storage):
    import asyncio
    from uuid import uuid4
    from sqlalchemy import delete
    from app.models.studio import FileItem
    from tests.services.test_task_mysql import isolated_database_url
    from tests.directing.test_api import client_for
    engine = create_async_engine(isolated_database_url(), isolation_level='READ COMMITTED')
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    identity = uuid4().hex
    file_id = None
    try:
        async with client_for(sessions) as http:
            uploaded = await http.post("/api/v1/studio/files/upload", files={"file": ("actor.png", PNG, "image/png")})
            uploaded.raise_for_status()
            file_id = uploaded.json()["data"]["id"]
            body = {"id": identity, "name": identity, "images": [{"file_id": file_id, "view_angle": "LEFT"}]}
            results = await asyncio.gather(*(http.post("/api/v1/studio/entities/actor/image-source", json=body) for _ in range(2)))
            assert [result.status_code for result in results] == [201, 201]
            assert all(result.json()["data"]["id"] == identity for result in results)
            images = (await http.get(f"/api/v1/studio/entities/actor/{identity}/images")).json()["data"]["items"]
            assert len(images) == 1
            path = f"/api/v1/studio/entities/actor/{identity}"
            review = (await http.get(path + "/removal")).json()["data"]["review"]
            (await http.delete(path, params={"review": review})).raise_for_status()
    finally:
        async with sessions.begin() as db:
            await db.execute(delete(FileItem).where(FileItem.id == file_id))
        await engine.dispose()


@pytest.mark.asyncio
@pytest.mark.parametrize("kind", ["actor", "scene", "prop", "costume"])
async def test_project_link_requires_an_independent_project_object(client, kind):
    assert (await client.post("/api/v1/studio/projects", json={"id": "p", "name": "项目", "style": "真人都市"})).status_code == 201
    assert (await client.post(f"/api/v1/studio/entities/{kind}", json={"id": "library", "name": "库中原件"})).status_code == 201
    linked = await client.post(f"/api/v1/studio/project-assets/{kind}", json={"project_id": "p", "asset_id": "library"})
    assert linked.status_code == 400, linked.text
    assert (await client.post(f"/api/v1/studio/entities/{kind}", json={"id": "private", "name": "项目对象", "project_id": "p"})).status_code == 201
    private_link = await client.post(f"/api/v1/studio/project-assets/{kind}", json={"project_id": "p", "asset_id": "private"})
    assert private_link.status_code == 201
    assert (await client.delete(f"/api/v1/studio/project-assets/{kind}/{private_link.json()['data']['id']}")).status_code == 404


@pytest.mark.asyncio
@pytest.mark.parametrize("kind", ["character", "scene", "prop"])
async def test_project_exact_name_candidates_are_distinct_from_keyword_search(client, kind):
    await client.post('/api/v1/studio/projects', json={'id': 'candidate-project', 'name': '候选项目', 'style': '真人都市'})
    for index, name in enumerate(['张三', '张三的朋友', '李四']):
        response = await client.post(f'/api/v1/studio/entities/{kind}', json={
            'id': f'candidate-{index}', 'name': name, 'project_id': 'candidate-project'})
        assert response.status_code == 201, response.text
    assert (await client.post('/api/v1/studio/projects', json={'id': 'other-project', 'name': '其他项目', 'style': '真人都市'})).status_code == 201
    assert (await client.post(f'/api/v1/studio/entities/{kind}', json={'id': 'foreign', 'name': '张三', 'project_id': 'other-project'})).status_code == 201
    matches = await client.get(f'/api/v1/studio/entities/{kind}', params={
        'project_id': 'candidate-project', 'exact_name': ' 张三 '})
    assert matches.status_code == 200, matches.text
    assert [item['name'] for item in matches.json()['data']['items']] == ['张三']
    missing = await client.get(f'/api/v1/studio/entities/{kind}', params={
        'project_id': 'candidate-project', 'exact_name': '不存在'})
    assert missing.json()['data']['pagination']['total'] == 0


@pytest.mark.asyncio
@pytest.mark.parametrize('kind', ['character', 'scene', 'prop'])
async def test_project_upload_creates_independent_owned_resource_and_replays(client, kind):
    project = (await client.post('/api/v1/studio/projects', json={'id': 'project', 'name': '上传项目', 'style': '真人都市'})).json()['data']['id']
    upload = await client.post('/api/v1/studio/files/upload', data={'project_id': project, 'usage_kind': 'generation_upload'},
        files={'file': ('portrait.png', b'image', 'image/png')})
    assert upload.status_code == 201, upload.text
    file_id = upload.json()['data']['id']
    path = f'/api/v1/studio/entities/{kind}'
    body = {'id': 'project-upload', 'project_id': project, 'name': '本场对象',
        'images': [{'file_id': file_id, 'view_angle': 'LEFT'}, {'file_id': file_id, 'view_angle': 'FRONT'}]}
    created = await client.post(path + '/image-source', json=body)
    if kind == 'character':
        assert created.status_code == 409, created.text
        assert (await client.post(path + '/image-source', json=body)).status_code == 409
        assert (await client.get(path + '/project-upload')).status_code == 404
        return
    assert created.status_code == 201, created.text
    assert created.json()['data']['project_id'] == project
    assert created.json()['data']['origin'] == 'upload'
    assert created.json()['data']['description'] == ''
    assert (await client.post(path + '/image-source', json=body)).json()['data']['id'] == 'project-upload'
    pictures = (await client.get(path + '/project-upload/images')).json()['data']['items']
    assert len(pictures) == 2
    assert [image['is_primary'] for image in pictures] == [True, False]
    assert [image['is_view_default'] for image in pictures] == [True, True]
    assert [image['view_angle'] for image in pictures] == ['LEFT', 'FRONT']
    assert (await client.post(path + '/image-source', json={**body, 'name': '另一个内容'})).status_code == 409
    assert (await client.post(path + '/image-source', json={**body, 'id': 'duplicate-name'})).status_code == 409
    assert not (await client.get(path)).json()['data']['items']
    project_rows = (await client.get(path, params={'project_id': project})).json()['data']['items']
    assert [item['id'] for item in project_rows] == ['project-upload']


@pytest.mark.asyncio
@pytest.mark.parametrize('kind', ['character', 'scene', 'prop'])
async def test_project_upload_details_confirm_then_save_and_reopen(client_db, kind):
    client, sessions = client_db
    project = (await client.post('/api/v1/studio/projects', json={'id': 'project', 'name': '上传项目', 'style': '真人都市'})).json()['data']['id']
    upload = await client.post('/api/v1/studio/files/upload', data={'project_id': project, 'usage_kind': 'generation_upload'}, files={'file': ('image.png', b'image', 'image/png')})
    file_id = upload.json()['data']['id']
    path = f'/api/v1/studio/entities/{kind}/project-detail'
    created = await client.post(f'/api/v1/studio/entities/{kind}/image-source', json={'id': 'project-detail', 'name': '图片对象', 'project_id': project, 'images': [{'file_id': file_id, 'view_angle': 'FRONT'}]})
    if kind == 'character':
        assert created.status_code == 409
        from app.models.studio import Character, CharacterImage
        async with sessions() as db:
            db.add(Character(id='project-detail', project_id=project, name='历史角色', origin='upload'))
            await db.flush()
            db.add(CharacterImage(character_id='project-detail', file_id=file_id, is_primary=True, is_view_default=True))
            await db.commit()
        created = await client.get(path)
    else:
        assert created.status_code == 201, created.text
    assert not created.json()['data']['details_editable']
    fields = {'description': '自己的角色设定'} if kind == 'character' else {'supplementary_info': '自己的对象设定'}
    assert (await client.patch(path, json=fields)).status_code == 403
    if kind == 'character':
        fields['expected_settings'] = {'description': created.json()['data']['description']}
    opened = await client.patch(path, json={**fields, 'details_editable': True})
    assert opened.status_code == 200, opened.text
    saved = (await client.get(path)).json()['data']
    assert saved['details_editable'] is True
    assert saved['style'] is None and saved['visual_style'] is None
    style = {'style': '国漫', 'visual_style': '动漫'}
    if kind == 'character':
        style['expected_settings'] = {'style': None, 'visual_style': None}
        fields['expected_settings'] = {'description': saved['description']}
    assert (await client.patch(path, json=style)).status_code == 200
    listed = (await client.get(f'/api/v1/studio/entities/{kind}', params={'project_id': project, 'style': '国漫'})).json()['data']['items']
    assert any(item['id'] == 'project-detail' for item in listed)
    images = (await client.get(path + '/images')).json()['data']['items']
    rendered = await client.post(f"/api/v1/studio/generation-prompts/assets/{kind}/project-detail/slots/{images[0]['id']}/render", json={'references': [{'file_id': file_id, 'role': 'design'}]})
    assert rendered.status_code == 200, rendered.text
    assert next(iter(fields.values())) in rendered.json()['data']['execution_prompt']
    assert (await client.patch(path, json=fields)).status_code == 200
    assert (await client.patch(path, json={'details_editable': False})).status_code == 422


@pytest.mark.asyncio
async def test_project_upload_rejects_foreign_files_types_and_invalid_scope(client):
    for project in ['own', 'foreign']:
        assert (await client.post('/api/v1/studio/projects', json={'id': project, 'name': project, 'style': '真人都市'})).status_code == 201
    upload = await client.post('/api/v1/studio/files/upload', data={'project_id': 'foreign', 'usage_kind': 'generation_upload'}, files={'file': ('image.png', b'image', 'image/png')})
    file_id = upload.json()['data']['id']
    body = {'id': 'rejected', 'name': '对象', 'project_id': 'own', 'images': [{'file_id': file_id, 'view_angle': 'FRONT'}]}
    for kind in ['character', 'scene', 'prop']:
        assert (await client.post(f'/api/v1/studio/entities/{kind}/image-source', json=body)).status_code == (409 if kind == 'character' else 422)
        assert (await client.post(f'/api/v1/studio/entities/{kind}/image-source', json={**body, 'project_id': 'missing'})).status_code == 404
        assert (await client.post(f'/api/v1/studio/entities/{kind}/image-source', json={**body, 'images': [{'file_id': file_id, 'view_angle': 'RIGHT'}]})).status_code == 422
    assert (await client.post('/api/v1/studio/entities/actor/image-source', json=body)).status_code == 403
    assert (await client.post('/api/v1/studio/entities/costume/image-source', json=body)).status_code == 422
    assert (await client.post('/api/v1/studio/entities/character/image-source', json={**body, 'project_id': None})).status_code == 422


@pytest.mark.asyncio
async def test_saved_reference_blocks_file_deletion_until_last_owner_releases(client):
    base = "/api/v1/studio"
    uploaded = await client.post(base + "/files/upload", files={"file": ("reference.png", b"img", "image/png")})
    file_id = uploaded.json()["data"]["id"]
    path = base + "/entities/scene"
    for name in ("屋内", "屋外"):
        result = await client.post(path, json={"id": name, "name": name, "references": [{"file_id": file_id, "role": "design"}]})
        assert result.status_code == 201
    delete_url = base + "/files/" + file_id
    response = await client.delete(delete_url)
    assert response.status_code == 409
    assert all(word in response.text for word in ("屋内", "屋外", "共享库", "reference"))
    assert (await client.patch(path + "/屋内", json={"references": []})).status_code == 200
    assert (await client.delete(delete_url)).status_code == 409
    deleted = await client.delete(path + "/屋外")
    assert deleted.status_code == 200
    assert deleted.json() == {"code": 200, "message": "success", "data": None, "meta": None}
    assert (await client.get(path + "/屋外")).status_code == 404
    assert (await client.delete(delete_url)).status_code == 200


@pytest.mark.asyncio
async def test_retired_profile_preserves_uploaded_reference(client):
    await client.post("/api/v1/studio/projects", json={"id": "p", "name": "项目", "style": "真人都市"})
    upload = await client.post("/api/v1/studio/files/upload", files={"file": ("face.png", PNG, "image/png")})
    ref = {"file_id": upload.json()["data"]["id"], "role": "identity"}
    path = "/api/v1/studio/entities/character"
    created = await client.post(path, json={"id": "r", "name": "林渡", "project_id": "p", "references": [ref]})
    assert created.status_code == 201, created.text
    payload = {"source": ref, "view_angle": "LEFT"}
    wrong = {**payload, "source": {**ref, "role": "style"}}
    assert (await client.post(path + "/r/profile-images", json=wrong)).status_code == 409
    result = await client.post(path + "/r/profile-images", json=payload)
    assert result.status_code == 409, result.text
    assert (await client.get(path + "/r/images")).json()["data"]["items"] == []
    assert (await client.get(path + "/r")).json()["data"]["references"] == created.json()["data"]["references"]


@pytest.mark.asyncio
async def test_portrait_creation_preserves_first_default_and_checks_files(client):
    base = "/api/v1/studio"
    path = base + "/entities/actor/image-source"
    async def upload(data):
        response = await client.post(base + "/files/upload", files={"file": ("actor.png", data, "image/png")})
        return response.json()["data"]["id"]

    first, second, fake = await upload(PNG), await upload(PNG), await upload(b"broken")
    body = {"id": "new", "name": "江涛", "supplementary_info": "半身", "primary_file_id": second,
            "images": [{"file_id": item, "view_angle": "FRONT"} for item in (first, second)]}
    assert (await client.post(base + "/entities/scene/image-source", json=body)).status_code == 422
    assert (await client.post(path, json={**body, "primary_file_id": fake})).status_code == 422
    assert (await client.post(path, json={**body, "images": [*body["images"], {"file_id": fake, "view_angle": "UNKNOWN"}]})).status_code == 422
    assert (await client.post(path, json=body)).status_code == 201
    rows = (await client.get(base + "/entities/actor/new/images")).json()["data"]["items"]
    assert [row["file_id"] for row in rows if row["is_primary"]] == [second]
    assert [row["file_id"] for row in rows if row["is_view_default"]] == [first]


@pytest.mark.asyncio
async def test_unconfirmed_actor_without_role_needs_full_review(client_db):
    """历史图片演员失去角色来源后，仍由本人资料的首次保存决定是否生效。"""
    from app.models.studio import Actor
    client, sessions = client_db
    async with sessions() as db:
        db.add(Actor(id="legacy", name="历史演员", origin="project", hair="旧发色"))
        await db.commit()
    path = "/api/v1/studio/entities/actor/legacy"
    upload = await client.post("/api/v1/studio/files/upload", files={"file": ("actor.png", PNG, "image/png")})
    file_id = upload.json()["data"]["id"]
    image = await client.post(path + "/images", json={"file_id": file_id, "view_angle": "FRONT", "is_primary": True})
    preview = f"/api/v1/studio/generation-prompts/assets/actor/legacy/slots/{image.json()['data']['id']}/render"
    rendered = await client.post(preview, json={})
    assert rendered.status_code == 200, rendered.text
    assert "旧发色" not in rendered.json()["data"]["execution_prompt"]
    draft = await client.post("/api/v1/studio/generation-prompts/assets/draft/render", json={
        "asset_type": "actor", "resource": {"id": "legacy", "name": "历史演员", "hair": "草稿发色"},
    })
    assert draft.status_code == 200, draft.text
    assert draft.json()["data"]["variables_snapshot"]["description"] == ""
    fields = {"details_editable": True, "age_appearance": "30岁", "expected_settings": {"age_appearance": None}}
    assert (await client.patch(path, json=fields)).status_code == 409
    locked = (await client.get(path)).json()["data"]
    assert not locked["details_editable"] and locked["hair"] == "旧发色"
    derived = await client.post(path + "/derive", json={
        "id": "derived", "name": "衍生演员", "project_id": None, "hair": "旧发色",
        "expected_actor_fields": {"hair": "旧发色"},
    })
    assert derived.status_code == 422, derived.text
    assert locked["description"] == ""
    fields["hair"] = None
    fields["expected_settings"]["hair"] = "旧发色"
    opened = await client.patch(path, json=fields)
    assert opened.status_code == 200, opened.text
    reopened = (await client.get(path)).json()["data"]
    assert reopened["details_editable"] and reopened["hair"] is None
    assert reopened["age_appearance"] == "30岁"


def test_public_contract_retires_person_slot_writes_and_profile_choice():
    from app.main import app

    paths = app.openapi()["paths"]
    studio = "/api/v1/studio/"
    retired = {
        "entities/character/{entity_id}/profile-images",
        "generation-tasks/actors/{actor_id}/slots/{slot_id}/tasks",
        "generation-tasks/characters/{character_id}/slots/{slot_id}/tasks",
    }
    assert not {path for path in retired if "post" in paths.get(studio + path, {})}
    assert "post" in paths[studio + "generation-tasks/assets/{asset_type}/{asset_id}/slots/{slot_id}/tasks"]
    assert "post" in paths[studio + "generation-tasks/actor-portraits/{actor_id}"]
    assert "post" in paths[studio + "entities/character/{character_id}/looks"]


@pytest.mark.asyncio
async def test_global_deletion_requires_all_confirmed_projects(client):
    """单件跨项目删除只接受完整的当前归属，禁止按旧确认扩大范围。"""
    from uuid import uuid4

    files = "/api/v1/studio/files"
    for project in ("first", "second", "third"):
        created = await client.post("/api/v1/studio/projects", json={"id": project, "name": project, "style": "真人都市"})
        assert created.is_success, created.text
    uploaded = await client.post(f"{files}/upload", files={"file": ("shared.png", PNG, "image/png")},
                                 data={"project_id": "first"})
    path = f"{files}/{uploaded.json()['data']['id']}"
    joined = await client.put(f"{path}/projects/second", params={"request_id": str(uuid4())})
    assert joined.is_success, joined.text
    detail = (await client.get(path)).json()["data"]
    assert detail["can_request_deletion"] and detail["deletion_project_id"] is None
    ids = ["first", "second"]
    previous = {"confirmed_project_ids": ids, "confirmed_revision": detail["deletion_revision"]}
    assert (await client.delete(f"{path}/projects/second", params={"request_id": str(uuid4())})).is_success
    assert (await client.put(f"{path}/projects/second", params={"request_id": str(uuid4())})).is_success
    assert (await client.delete(path, params=previous)).status_code == 409
    assert (await client.delete(f"{files}/missing", params=previous)).status_code == 404
    revision = (await client.get(path)).json()["data"]["deletion_revision"]
    assert revision and revision != previous["confirmed_revision"]
    assert (await client.put(f"{path}/projects/second", params={"request_id": str(uuid4())})).is_success
    assert (await client.get(path)).json()["data"]["deletion_revision"] == revision
    confirmation = {"confirmed_revision": revision}
    for params in ({}, {"confirmed_project_ids": ids}, confirmation,
                   {"project_id": "first"}, {**confirmation, "confirmed_project_ids": ids[:1]},
                   {**confirmation, "confirmed_project_ids": ids * 2},
                   {**confirmation, "project_id": "second", "confirmed_project_ids": ids}):
        assert (await client.delete(path, params=params)).status_code == 409
    assert (await client.put(f"{path}/projects/third", params={"request_id": str(uuid4())})).is_success
    assert (await client.delete(path, params={"confirmed_project_ids": ids, "confirmed_revision": revision})).status_code == 409
    current = (await client.get(path)).json()["data"]
    assert set(current["projects"]) == {"first", "second", "third"}
    confirmed = {"confirmed_project_ids": ["third", *ids], "confirmed_revision": current["deletion_revision"]}
    accepted = await client.delete(path, params=confirmed)
    assert accepted.is_success, accepted.text
    pending = (await client.get(path)).json()["data"]
    assert pending["deletion_status"] == "pending" and not pending["projects"]
    assert (await client.delete(path, params=confirmed)).status_code == 409
    assert (await client.get(path)).json()["data"] == pending


@pytest.mark.asyncio
async def test_file_detail_separates_read_access_from_active_uses(client):
    files = "/api/v1/studio/files"
    upload = await client.post(files + "/upload", files={"file": ("actor.png", PNG, "image/png")})
    file_id = upload.json()["data"]["id"]
    detail = (await client.get(f"{files}/{file_id}")).json()["data"]
    assert detail["read_basis"] == "tenant_admin"
    assert detail["visible_usage_count"] == 0

    for count, (name, angle) in enumerate((("演员甲", "LEFT"), ("演员乙", "BACK")), 1):
        created = await client.post("/api/v1/studio/entities/actor/image-source", json={
            "id": f"actor-{count}", "name": name, "images": [{"file_id": file_id, "view_angle": angle}],
        })
        assert created.status_code == 201, created.text
        detail = (await client.get(f"{files}/{file_id}")).json()["data"]
        assert detail["read_basis"] == "tenant_admin"
        assert detail["visible_usage_count"] == count
        assert [(row["asset_id"], row["view_angle"]) for row in detail["asset_locations"]] == [
            ("actor-1", "LEFT"), ("actor-2", "BACK"),
        ][:count]
        assert not detail["can_request_deletion"]


@pytest.mark.asyncio
@pytest.mark.parametrize(("status", "remote", "error", "state"), [
    ("failed", "succeeded", "archive_failed", "recoverable"),
    ("failed", "failed", "provider_failed", "recoverable"),
    ("failed", None, "execution_interrupted", "unknown"),
    ("cancelled", "cancelled", None, "history"),
])
async def test_candidate_reference_waiting_for_archive_or_retry(client_db, status, remote, error, state):
    """按可恢复的远端回执保留输入，不因任务终态将所有输入归入历史。"""
    from app.models.task import Task, TaskInput

    client, sessions = client_db
    files = "/api/v1/studio/files"
    uploaded = await client.post(files + "/upload", files={"file": ("reference.png", PNG, "image/png")})
    file_id = uploaded.json()["data"]["id"]
    async with sessions() as db:
        db.add(Task(id="trial", initiator_user_id="admin", kind="image_generation", status=status,
                    target_type="library_appearance_candidate", target_id="default", execution_mode="remote",
                    provider_task_id="remote", remote_status=remote, error_code=error,
                    input_snapshot={"candidate_view": {"angle": "FRONT"}, "operation_input": {"count": 1}}))
        await db.flush()
        db.add(TaskInput(task_id="trial", role_path="references", ordinal=0, file_id=file_id))
        await db.commit()
    detail = (await client.get(files + "/" + file_id)).json()["data"]
    assert detail["task_locations"] == [{"task_id": "trial", "role": "input", "state": state}]
    assert detail["can_request_deletion"] is False
    assert detail["usage_status"] == ("history" if state == "history" else "in_use")
    if state != "recoverable":
        return
    async with sessions() as db:
        db.add(Task(id="retry", initiator_user_id="admin", kind="image_generation", retry_of_task_id="trial",
                    target_type="library_appearance_candidate", target_id="default"))
        await db.flush()
        db.add(TaskInput(task_id="retry", role_path="references", ordinal=0, file_id=file_id))
        await db.commit()
    detail = (await client.get(files + "/" + file_id)).json()["data"]
    assert detail["usage_count"] == 1
    assert {item["task_id"]: item["state"] for item in detail["task_locations"]} == {
        "trial": "history", "retry": "queued",
    }


@pytest.mark.asyncio
async def test_project_deletion_rejects_recreated_membership(client):
    """项目编号相同也不能用旧确认删除重新加入项目的个人文件。"""
    from uuid import uuid4

    files = "/api/v1/studio/files"
    project = {"project_id": "single"}
    created = await client.post("/api/v1/studio/projects", json={"id": "single", "name": "单项目", "style": "真人都市"})
    assert created.is_success
    image = {"file": ("shared.png", PNG, "image/png")}
    uploaded = await client.post(f"{files}/upload", files=image)
    path = f"{files}/{uploaded.json()['data']['id']}"
    membership = f"{path}/projects/single"
    assert (await client.put(membership, params={"request_id": str(uuid4())})).is_success
    opened = (await client.get(path)).json()["data"]
    assert opened["deletion_project_id"] == "single"
    assert (await client.delete(membership, params={"request_id": str(uuid4())})).is_success
    assert (await client.put(membership, params={"request_id": str(uuid4())})).is_success
    assert (await client.delete(path, params=project)).status_code == 409
    old = {**project, "confirmed_revision": opened["deletion_revision"]}
    assert (await client.delete(path, params=old)).status_code == 409
    current = (await client.get(path)).json()["data"]
    assert current["deletion_revision"] != opened["deletion_revision"]
    assert (await client.delete(path, params={**project, "confirmed_revision": current["deletion_revision"]})).is_success

    direct = await client.post(f"{files}/upload", files=image, data=project)
    assert (await client.delete(f"{files}/{direct.json()['data']['id']}", params=project)).is_success
