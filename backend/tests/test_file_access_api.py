"""通过文件和来源对象公开接口验证共享库中不同可信主体的访问依据。"""

import asyncio
from io import BytesIO
from datetime import timedelta
from pathlib import PurePosixPath
import os
from urllib.parse import urlsplit
from uuid import uuid4

from botocore.exceptions import ClientError
from PIL import Image
import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from tests.support.actor_photos import actor_photos
from app.api.identity import current_principal
from app.api.permissions import get_permission_policy
from app.config import settings
from app.core import storage
from app.core.db import Base
from app.core.contracts.storage import StoredFileMissing
from app.services.file_cleanup import FileCleaner, orphan_cleanup_scope
from app.core.identity import Principal, TenantMembership, UserIdentity
from app.core.permissions import ProjectAccess, ProjectPermissionPolicy
from app.core.tenant_access import TenantAccess
from app.dependencies import get_db
from app.main import app
from app.models.studio import FileItem
from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url, require_separate_mysql_database

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


class Members(ProjectPermissionPolicy):
    def __init__(self):
        self.tenant = uuid4().hex
        self.user = "owner"
        self.hidden = set()
        self.read = set()
        self.operate = set()
        self.expiring_project = None
        self.revoked = None

    def current(self):
        return Principal(
            user=UserIdentity(user_id=self.user, display_name=self.user),
            membership=TenantMembership(tenant_id=self.tenant, is_tenant_admin=self.user == "owner"),
        )

    async def resolve(self, *, tenant_id, user_id):
        from app.core.identity import InvalidMembership
        member = self.current()
        if tenant_id != member.membership.tenant_id or user_id != member.user.user_id:
            raise InvalidMembership
        return member

    async def access_for(self, principal, project_id):
        if project_id in self.hidden:
            return ProjectAccess.NONE
        if project_id and self.expiring_project == project_id:
            self.expiring_project = None
            self.revoked = project_id
            return ProjectAccess.OPERATE
        if project_id and project_id == self.revoked:
            return ProjectAccess.READ
        if principal.membership.is_tenant_admin or project_id in self.operate:
            return ProjectAccess.OPERATE
        return ProjectAccess.READ if project_id in self.read else ProjectAccess.NONE


@pytest_asyncio.fixture
async def api(monkeypatch):
    if os.getenv("JELLYFISH_TEST_STORAGE") != "1" or urlsplit(
        settings.s3_endpoint_url or ""
    ).hostname not in {"127.0.0.1", "localhost", "::1"}:
        pytest.skip("需要隔离本地测试桶")
    monkeypatch.setattr(settings, "s3_base_path", "validation/" + uuid4().hex)
    if os.getenv(TARGET_ENV):
        url = isolated_mysql_url(os.environ[TARGET_ENV])
        require_separate_mysql_database(url, allow_dispatched=True)
    else:
        url = "sqlite+aiosqlite:///:memory:"
    engine = create_async_engine(url)
    members = Members()
    members.engine = engine

    async def database():
        async with TenantAccess(members.current(), engine, policy=members, identity_provider=members).session() as db:
            yield db
            await db.commit()

    monkeypatch.setitem(app.dependency_overrides, get_db, database)
    monkeypatch.setitem(app.dependency_overrides, current_principal, members.current)
    monkeypatch.setitem(app.dependency_overrides, get_permission_policy, lambda: members)
    try:
        if engine.name == "sqlite":
            async with engine.begin() as connection:
                await connection.run_sync(Base.metadata.create_all)
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test/api/v1/studio/") as client:
            yield client, members
    finally:
        await engine.dispose()


def portrait_bytes():
    buffer = BytesIO()
    Image.new("RGB", (64, 64), "orange").save(buffer, format="PNG")
    return buffer.getvalue()


async def upload(client, *, content=b"sample", **fields):
    return await client.post("files/upload", files={"file": ("same.png", content, "image/png")}, data=fields)


async def test_independent_upload_private_even_with_same_name_and_bytes(api):
    client, members = api
    members.user = "alice"
    response = await upload(client)
    assert response.status_code == 201, response.text
    key = response.json()["data"]["id"]
    path = f"files/{key}"
    assert (await client.get(path + "/download")).content == b"sample"
    members.user = "ALICE"
    assert (await client.get(path)).status_code == 404
    assert (await client.get(path + "/download")).status_code == 404
    assert (await client.get("files")).json()["data"]["pagination"]["total"] == 0
    members.tenant = uuid4().hex
    members.user = "owner"
    other = (await upload(client)).json()["data"]["id"]
    assert (await client.get(path)).status_code == 404
    assert (await client.get(f"files/{other}/download")).content == b"sample"


async def create_project(client):
    key = uuid4().hex
    response = await client.post("projects", json={"id": key, "name": key, "style": "真人都市"})
    assert response.status_code == 201, response.text
    return key


async def test_legacy_thumbnail_and_unknown_size_follow_original_access(api):
    client, members = api
    project = await create_project(client)
    key = (await upload(client, project_id=project)).json()["data"]["id"]
    path = "files/" + key
    # 公开上传不产生未知大小或单独缩略图。仅在隔离库补齐这两个旧资料条件。
    tenant = TenantAccess(members.current(), members.engine, policy=members)
    preview = f"previews/{key}.png"
    await tenant.storage.upload_file(key=preview, data=b"preview", content_type="image/png")
    async with tenant.session() as db:
        item = await db.get(FileItem, key)
        item.thumbnail_key = preview
        item.size_bytes = None
        await db.commit()
    for scope in ({}, {"project_id": project}):
        listing = (await client.get("files", params=scope)).json()["data"]
        assert [entry["id"] for entry in listing["items"]] == [key]
        assert "size_bytes" not in listing["items"][0]
        large_unused = {"min_size_bytes": 10 * 1024 * 1024, "usage_status": "unused"}
        for condition in ({"min_size_bytes": 0}, {"max_size_bytes": 0}, large_unused):
            result = await client.get("files", params=scope | condition)
            assert result.json()["data"]["pagination"]["total"] == 0
    zero = (await upload(client, project_id=project, content=b"")).json()["data"]["id"]
    known = (await upload(client, project_id=project)).json()["data"]["id"]
    for scope in ({}, {"project_id": project}):
        for descending, expected in ((False, [zero, known, key]), (True, [known, zero, key])):
            ordered = await client.get("files", params=scope | {"order": "size_bytes", "is_desc": descending})
            assert [item["id"] for item in ordered.json()["data"]["items"]] == expected
    members.user = "reader"
    members.read = {project}
    assert (await client.get(path + "/thumbnail")).content == b"preview"
    assert (await client.get(path + "/download")).content == b"sample"
    members.read.clear()
    assert (await client.get(path + "/thumbnail")).status_code == 404
    assert (await client.get(path + "/download", headers={"Range": "bytes=1-3"})).status_code == 404


async def test_one_authorized_usage_does_not_disclose_others(api):
    client, members = api
    first, second = await create_project(client), await create_project(client)
    response = await upload(client, project_id=first, usage_kind="upload", source_ref="visible")
    assert response.status_code == 201, response.text
    path = "files/" + response.json()["data"]["id"]
    link = {"project_id": second, "usage_kind": "upload", "source_ref": "private"}
    attached = await client.patch(path, json={"usage": link})
    assert attached.status_code == 200, attached.text
    assert len((await client.get(path)).json()["data"]["usages"]) == 2
    assert (await upload(client, project_id=second, usage_kind="upload")).status_code == 201

    members.user = "reader"
    members.read = {first}
    detail = await client.get(path)
    assert detail.status_code == 200, detail.text
    assert [row["source_ref"] for row in detail.json()["data"]["usages"]] == ["visible"]
    assert (await client.get(path + "/download")).content == b"sample"
    for params in ({}, {"project_id": first}):
        page = await client.get("files", params=params)
        assert page.json()["data"]["pagination"]["total"] == 1
    assert (await client.get("files", params={"project_id": second})).status_code == 403
    assert (await client.patch(path, json={"usage": link})).status_code == 403
    assert (await upload(client, project_id=first, usage_kind="upload")).status_code == 403
    # 切换到第二个有效依据，重复分段请求；最后一条失效时不返回区间信息。
    members.read = {second}
    for _ in range(2):
        part = await client.get(path + "/download", headers={"Range": "bytes=1-3"})
        assert (part.status_code, part.content) == (206, b"amp")
        assert part.headers["content-range"] == "bytes 1-3/6"
        assert "no-store" in part.headers["cache-control"]
    members.read.clear()
    for header in ("bytes=1-3", "bytes=100-"):
        denied = await client.get(path + "/download", headers={"Range": header})
        assert denied.status_code == 404
        assert "content-range" not in denied.headers
    assert (await client.get(path)).status_code == 404
    assert (await client.get(path + "/download")).status_code == 404
    assert (await client.get("files")).json()["data"]["pagination"]["total"] == 0


async def test_image_source_rechecks_direct_file_and_explicit_parent(api):
    client, members = api
    project = await create_project(client)
    key = (await upload(client, project_id=project, usage_kind="upload")).json()["data"]["id"]
    endpoint = "entities/scene/image-source"

    def body(**fields):
        return {"id": uuid4().hex, "name": uuid4().hex, **fields}

    images = [{"file_id": key, "view_angle": "FRONT"}]
    original = await client.post(endpoint, json=body(images=images, project_id=project))
    assert original.status_code == 201, original.text
    other = await create_project(client)
    source = body(project_id=other, source_id=original.json()["data"]["id"])
    assert (await client.post(endpoint, json=source)).status_code == 404
    members.user = "reader"
    members.read = {project}
    assert (await client.get(f"files/{key}")).status_code == 200
    assert (await client.post(endpoint, json=body(images=images))).status_code == 403
    assert (await client.post(endpoint, json=body(images=images, project_id=other))).status_code == 403
    members.read.clear()
    assert (await client.post(endpoint, json=body(images=images))).status_code == 404
    members.user = "owner"
    members.tenant = uuid4().hex
    assert (await client.post(endpoint, json=body(images=images))).status_code == 404
    assert (await upload(client, project_id=project, usage_kind="upload")).status_code == 404


async def test_project_only_upload_does_not_give_permanent_personal_right(api):
    client, members = api
    project = await create_project(client)
    members.user = "editor"
    members.operate.add(project)
    linked = await upload(client, project_id=project, usage_kind="upload")
    assert linked.status_code == 201, linked.text
    path = "files/" + linked.json()["data"]["id"]
    independent = "files/" + (await upload(client)).json()["data"]["id"]
    assert (await client.get(path + "/download")).content == b"sample"
    members.operate.clear()
    assert (await client.get(path + "/download")).status_code == 404
    assert (await client.get(independent + "/download")).content == b"sample"


async def test_release_only_the_authorized_project_and_protect_other_references(api):
    client, members = api
    first, second = await create_project(client), await create_project(client)
    key = (await upload(client, project_id=first, usage_kind="generation_upload")).json()["data"]["id"]
    path = "files/" + key
    release = path + "/upload-retention"
    link = {"project_id": second, "usage_kind": "generation_upload"}
    assert (await client.patch(path, json={"usage": link})).status_code == 200
    owner = uuid4().hex
    scene = "entities/scene/" + owner
    created = await client.post("entities/scene", json={"id": owner, "name": owner, "project_id": second})
    assert created.status_code == 201, created.text
    refs = [{"role": "design", "file_id": key}]
    saved = await client.patch(scene, json={"references": refs})
    assert saved.status_code == 200, saved.text

    members.user = "editor"
    members.read = {first}
    assert (await client.delete(release, params={"project_id": first})).status_code == 403
    members.operate = {first}
    assert (await client.patch(path, json={"name": "other"})).status_code == 403
    assert (await client.delete(path)).status_code == 403
    removed = await client.delete(release, params={"project_id": first})
    assert owner not in removed.text and second not in removed.text
    assert removed.status_code == 200, removed.text
    assert (await client.get(path + "/download")).status_code == 404
    members.read = {second}
    assert (await client.get(path + "/download")).content == b"sample"
    assert [row["project_id"] for row in (await client.get(path)).json()["data"]["usages"]] == [second]

    members.user = "owner"
    assert (await client.patch(path, json={"name": "shared"})).status_code == 200
    members.hidden.add(second)
    denied = await client.delete(path)
    assert denied.status_code == 409
    assert owner not in denied.text and second not in denied.text
    members.hidden.clear()
    assert (await client.delete(release, params={"project_id": second})).status_code == 409
    assert (await client.patch(scene, json={"references": []})).status_code == 200
    assert (await client.delete(release, params={"project_id": second})).status_code == 200
    assert (await client.delete(path)).status_code == 200
    assert (await client.get(path + "/download")).status_code == 410
    assert (await client.patch(path, json={"usage": link})).status_code == 410


async def test_worker_removes_only_authorized_bytes(api, monkeypatch):
    client, members = api
    key = (await upload(client)).json()["data"]["id"]
    tenant = TenantAccess(members.current(), members.engine).storage
    name = f"files/{key}.png"
    assert await tenant.download_file(key=name) == b"sample"
    assert (await client.delete("files/" + key)).status_code == 200
    failures = "files/deletion/failures"
    with monkeypatch.context() as fault:
        fault.setattr(settings, "s3_bucket_name", "missing-" + uuid4().hex)
        await FileCleaner(async_sessionmaker(members.engine)).run_once()
        result = (await client.get(failures)).json()["data"]
        assert [item["id"] for item in result["items"]] == [key]
    assert await tenant.download_file(key=name) == b"sample"
    members.user = "other"
    assert (await client.get(failures)).json()["data"]["pagination"]["total"] == 0
    members.user = "owner"
    members.tenant = uuid4().hex
    assert (await client.get(failures)).json()["data"]["pagination"]["total"] == 0
    other = "files/" + (await upload(client)).json()["data"]["id"]
    await FileCleaner(async_sessionmaker(members.engine)).run_once()
    assert (await client.get(other + "/download")).content == b"sample"
    with pytest.raises(StoredFileMissing):
        await tenant.get_file_info(key=name)


async def test_library_transfer_requires_both_scopes_and_independent_files(api):
    """经入库、导入和下载观察来源失权及同号不同对象的文件归属。"""
    client, members = api
    source, first, second = [await create_project(client) for _ in range(3)]
    original = uuid4().hex
    path = f"entities/actor/{original}"
    created = await client.post("entities/actor", json={"id": original, "name": original, "project_id": source})
    assert created.status_code == 201, created.text
    portrait = portrait_bytes()
    file_id = (await upload(client, content=portrait, project_id=source, usage_kind="upload")).json()["data"]["id"]
    assert (await client.post(path + "/images", json={"file_id": file_id})).status_code == 201
    assert (await client.get("entities/actor")).json()["data"]["pagination"]["total"] == 0
    members.user = "editor"
    members.operate = {source}
    assert (await client.post(path + "/publish-to-library", json={})).status_code == 403
    members.user = "owner"
    published = await client.post(path + "/publish-to-library", json={"expected_profile_images": await actor_photos(client, path)})
    assert published.status_code == 201, published.text
    library = published.json()["data"]["id"]

    async def image(kind, key):
        rows = await client.get(f"entities/{kind}/{key}/images")
        return rows.json()["data"]["items"][0]["file_id"]

    shared = await image("actor", library)
    photos = await actor_photos(client, f"entities/actor/{library}")
    members.user = "editor"
    members.operate.clear()
    members.read = {first}
    assert (await client.get(path)).status_code == 403
    assert (await client.get(f"files/{file_id}/download")).status_code == 404
    assert (await client.get(f"files/{shared}/download")).content == portrait
    target = uuid4().hex
    body = {"id": target, "name": target, "source_id": library, "project_id": first, "expected_profile_images": photos}
    assert (await client.post("entities/actor/image-source", json=body)).status_code == 403
    members.operate = {first, second}
    copied = {file_id, shared}
    for kind, project in (("actor", first), ("character", second)):
        imported = await client.post(f"entities/{kind}/image-source", json={**body, "project_id": project})
        if kind == "character":
            assert imported.status_code == 409, imported.text
            assert (await client.get(f"entities/character/{target}")).status_code == 404
            continue
        assert imported.status_code == 201, imported.text
        key = await image(kind, target)
        assert key not in copied
        assert (await client.get(f"files/{key}/download")).content == portrait
        copied.add(key)
    members.user = "owner"
    members.tenant = uuid4().hex
    other = await create_project(client)
    assert (await client.post("entities/actor/image-source", json={**body, "project_id": other})).status_code == 404
    assert (await client.post(path + "/publish-to-library", json={})).status_code == 404


@pytest.mark.parametrize("mode", ["publish", "import", "update"])
@pytest.mark.parametrize("delete_fails", [False, True])
async def test_transfer_rolls_back_if_write_access_expires(api, mode, delete_fails, monkeypatch):
    """受理时允许，生效时项目已失权，恢复后同一请求只产生一个完整副本。"""
    client, members = api
    publish = mode != "import"
    project = await create_project(client)
    original = uuid4().hex
    source = f"entities/actor/{original}"
    body = {"id": original, "name": original}
    if publish:
        body["project_id"] = project
    assert (await client.post("entities/actor", json=body)).status_code == 201
    portrait = portrait_bytes()
    file_id = (await upload(client, content=portrait)).json()["data"]["id"]
    assert (await client.post(source + "/images", json={"file_id": file_id})).status_code == 201

    target = uuid4().hex
    url = source + "/publish-to-library" if publish else "entities/actor/image-source"
    request = {"name": target} if publish else {
        "id": target, "project_id": project, "source_id": original, "name": target,
    }
    request["expected_profile_images"] = await actor_photos(client, source)
    if mode == "update":
        published = await client.post(url, json=request)
        assert published.status_code == 201, published.text
        target = published.json()["data"]["id"]
        destination = f"entities/actor/{target}"
        retained = await actor_photos(client, destination)
        previous = (await client.get(destination)).json()["data"]
        url = source + "/update-library-copy"
        request = {
            "request_id": str(uuid4()), "target_id": target,
            "expected_source": {"supplementary_info": ""}, "expected_target": {"supplementary_info": ""},
            "values": {"supplementary_info": "惯用左手"},
            "append_images": request["expected_profile_images"], "retained_images": retained,
        }
    store = TenantAccess(members.current(), members.engine).storage
    before, _ = await store.list_files_page(prefix="files/")
    members.expiring_project = project
    # 真实上传成功后，仅在 MinIO 删除请求发出前注入一次失败。
    s3 = storage._build_s3_client()
    puts, deletes = [], []

    def uploaded(http_response, **_kwargs):
        puts.append(http_response.status_code)

    def deleting(params, **_kwargs):
        deletes.append(params["Key"])
        if delete_fails:
            raise ClientError({"Error": {"Code": "ServiceUnavailable"}}, "DeleteObject")

    s3.meta.events.register("after-call.s3.PutObject", uploaded)
    s3.meta.events.register("before-parameter-build.s3.DeleteObject", deleting)
    with monkeypatch.context() as patch:
        patch.setattr(storage, "_build_s3_client", lambda: s3)
        denied = await client.post(url, json=request)
    assert puts == [200]
    assert len(deletes) == 1
    assert denied.status_code == 403, denied.text
    members.revoked = None
    if mode == "update":
        assert (await client.get(destination)).json()["data"] == previous
        assert await actor_photos(client, destination) == retained
    else:
        assert (await client.get(source)).json()["data"]["library_copy_id"] is None
    assert (await client.get(f"files/{file_id}/download")).content == portrait
    result = await client.get("entities/actor", params={} if publish else {"project_id": project})
    assert result.json()["data"]["pagination"]["total"] == (1 if mode == "update" else 0)
    after, _ = await store.list_files_page(prefix="files/")
    original_keys = {obj.key for obj in before}
    orphan = "files/" + deletes[0].rsplit("/", 1)[-1]
    assert orphan not in original_keys
    assert (await client.get(f"files/{PurePosixPath(orphan).stem}/download")).status_code == 404
    assert {obj.key for obj in after} == (original_keys | {orphan} if delete_fails else original_keys)
    if delete_fails:
        assert await store.download_file(key=orphan) == portrait
    # 仅补偿失败时有孤儿，Worker 必须等宽限期结束才删除。
    if delete_fails and members.engine.name == "mysql":
        members.user = "reader"
        assert (await client.get(f"files/{file_id}/download")).status_code == (404 if publish else 200)
        await _check_orphan_cleanup(members, monkeypatch, store, original_keys, orphan)
        members.user = "owner"
        assert (await client.get(f"files/{file_id}/download")).content == portrait
    if mode == "update":
        old_file = retained[0]["file_id"]
        assert (await client.get(f"files/{old_file}/download")).content == portrait
        members.user = "reader"
        assert (await client.get(f"files/{file_id}/download")).status_code == 404
        assert (await client.get(f"files/{old_file}/download")).content == portrait
        members.user = "owner"
    created = await client.post(url, json=request)
    if mode == "update":
        assert created.status_code == 200, created.text
        receipt = created.json()["data"]
        assert (await client.post(url, json=request)).json()["data"] == {**receipt, "appended_ids": {}}
        assert (await client.get(destination)).json()["data"]["supplementary_info"] == "惯用左手"
        rows = await actor_photos(client, destination)
        assert len(rows) == 2 and retained[0] in rows
        added = next(row for row in rows if row != retained[0])
        assert receipt["appended_ids"] == {str(request["append_images"][0]["id"]): added["id"]}
        assert added["file_id"] not in {old_file, file_id}
        assert (await client.get(f"files/{added['file_id']}/download")).content == portrait
        detail = (await client.get(f"files/{added['file_id']}")).json()["data"]
        assert detail["usage_count"] == 1
        assert detail["asset_locations"][0]["image_id"] == added["id"]
        return
    assert created.status_code == 201, created.text
    key = created.json()["data"]["id"]
    assert (await client.post(url, json=request)).json()["data"]["id"] == key
    images = (await client.get(f"entities/actor/{key}/images")).json()["data"]["items"]
    assert len(images) == 1 and images[0]["file_id"] != file_id
    assert (await client.get(f"files/{images[0]['file_id']}/download")).content == portrait


async def _check_orphan_cleanup(members, monkeypatch, store, original_keys, orphan):
    """在真实桶中核对孤儿宽限期、租户隔离和原件保护。"""
    grant = orphan_cleanup_scope(members.engine.url, tenant_id=members.tenant)
    monkeypatch.setattr(settings, "s3_orphan_cleanup_scope", grant)
    cleaner = FileCleaner(async_sessionmaker(members.engine))
    for _ in range(3):
        await cleaner.run_once()
    remaining, _ = await store.list_files_page(prefix="files/")
    assert {obj.key for obj in remaining} == original_keys | {orphan}
    # 使用真实存储请求，仅在 S3 响应边界将修改时间提前两天。
    s3 = storage._build_s3_client()

    def age_objects(parsed, **_kwargs):
        for row in parsed.get("Contents", []):
            row["LastModified"] -= timedelta(days=2)

    s3.meta.events.register("after-call.s3.ListObjectsV2", age_objects)
    monkeypatch.setattr(storage, "_build_s3_client", lambda: s3)
    other = Members()
    other_store = TenantAccess(other.current(), members.engine).storage
    await other_store.upload_file(key=orphan, data=b"other")
    for _ in range(4):
        await cleaner.run_once()
    remaining, _ = await store.list_files_page(prefix="files/")
    assert {obj.key for obj in remaining} == original_keys
    assert await other_store.download_file(key=orphan) == b"other"


@pytest.mark.parametrize("attach_first", [True, False])
async def test_delete_and_hidden_reference_serialize(api, monkeypatch, attach_first):
    """让第一条公开请求持有事务，第二条请求不能同时删掉已引用文件或引用已删文件。"""
    client, members = api
    if members.engine.name != "mysql":
        pytest.skip("需要隔离 MySQL 行锁")
    project = await create_project(client)
    file_id = (await upload(client)).json()["data"]["id"]
    path = "files/" + file_id
    usage = {"project_id": project, "usage_kind": "upload", "source_ref": "hidden"}
    entered, staged, release = asyncio.Event(), asyncio.Event(), asyncio.Event()

    async def database():
        async with TenantAccess(members.current(), members.engine, policy=members).session() as db:
            first = not staged.is_set()
            if not first:
                entered.set()
            yield db
            if first:
                staged.set()
                await release.wait()
            await db.commit()

    async def request(attach):
        if attach:
            members.hidden.clear()
            return await client.patch(path, json={"usage": usage})
        members.hidden.add(project)
        return await client.delete(path)

    with monkeypatch.context() as scope:
        scope.setitem(app.dependency_overrides, get_db, database)
        async with asyncio.timeout(15), asyncio.TaskGroup() as requests:
            first = requests.create_task(request(attach_first))
            await staged.wait()
            second = requests.create_task(request(not attach_first))
            await entered.wait()
            release.set()
    attached, removed = (first.result(), second.result()) if attach_first else (second.result(), first.result())
    assert project not in removed.text and "hidden" not in removed.text
    assert (attached.status_code, removed.status_code) == ((200, 409) if attach_first else (410, 200))
    members.hidden.clear()
    await FileCleaner(async_sessionmaker(members.engine)).run_once()
    result = await client.get(path + "/download")
    if attach_first:
        assert result.content == b"sample"
        assert (await client.get(path)).json()["data"]["usages"][0]["project_id"] == project
    else:
        assert result.status_code == 410
