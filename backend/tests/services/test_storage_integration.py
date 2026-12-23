"""真实对象存储联调：仅操作独立随机前缀，不调用生成供应商。"""

import asyncio
import base64
import os
import json
from uuid import uuid4

import httpx
import pytest
from botocore.exceptions import ClientError
from fastapi import HTTPException
from pydantic import SecretStr
from sqlalchemy.ext.asyncio import create_async_engine

from tests.test_generation_canvas_runs import runtime
from tests.test_asset_task_access import asset_api
from tests.test_kling_canvas_recovery import upload_reference, tick, submit
from app.task_worker import TaskWorker
from app.core.permissions import SingleUserPermissionPolicy, ProjectAccess
from app.config import settings
from app.core import storage
from app.core.contracts.storage import StorageFailure
from app.core.identity import TenantMembership, SingleUserIdentityProvider
from app.core.tenant_access import TenantAccess
from app.core.tenant_storage import TenantStorageBackend
from app.core.db import Base
from app.core.integrations.media_provider import MediaResult
from app.models.studio_prompts_files_timeline import FileItem
from app.models.task import TaskOutput
from app.services.file_cleanup import FileCleaner
from app.services.generation.media_execution import store_media_output
from app.services.studio.files import delete_file
from app.services.task_queries import TaskQueries
from app.services.task_service import TaskService

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


async def authorized():
    """受控接收方测试的当前资格。"""


DEFAULT = TenantMembership(tenant_id="default", is_tenant_admin=True)


@pytest.fixture
def delivery(monkeypatch):
    if os.environ.get("JELLYFISH_TEST_STORAGE") != "1":
        pytest.skip("Requires isolated storage")
    endpoint = httpx.URL(settings.s3_endpoint_url or "")
    if endpoint.host not in {"localhost", "127.0.0.1", "::1"}:
        pytest.skip("Requires isolated local storage")
    bucket = f"s02d-delivery-{uuid4().hex}"
    monkeypatch.setattr(settings, "s3_base_path", f"validation/{uuid4().hex}")
    monkeypatch.setattr(settings, "s3_external_bucket_name", bucket)
    monkeypatch.setattr(settings, "s3_external_endpoint_url", str(endpoint))
    monkeypatch.setattr(settings, "s3_external_access_key_id", settings.s3_access_key_id)
    monkeypatch.setattr(settings, "s3_external_secret_access_key", SecretStr(settings.s3_secret_access_key))
    monkeypatch.setattr(settings, "s3_external_addressing_style", "path")
    monkeypatch.setattr(storage, "_require_provider_endpoint", lambda _: None)
    client = storage._build_s3_client()
    client.create_bucket(Bucket=bucket)
    try:
        yield client, bucket
    finally:
        for item in client.list_objects_v2(Bucket=bucket).get("Contents", []):
            client.delete_object(Bucket=bucket, Key=item["Key"])
        client.delete_bucket(Bucket=bucket)
        for item in client.list_objects_v2(Bucket=settings.s3_bucket_name, Prefix=settings.s3_base_path + "/").get("Contents", []):
            client.delete_object(Bucket=settings.s3_bucket_name, Key=item["Key"])


async def test_signed_provider_get_reads_copy_and_expires(delivery, monkeypatch):
    """只缩短 GET 有效期，HEAD 和 PUT 使用真实时间。"""
    _, bucket = delivery
    monkeypatch.setattr(storage, "PROVIDER_MEDIA_URL_TTL", 3)
    key = "files/signed clip.mp4"
    other = TenantMembership(tenant_id="other", is_tenant_admin=True)
    scopes = [TenantStorageBackend(storage.storage_backend, m) for m in (DEFAULT, other)]
    for scope in scopes:
        await scope.upload_file(key=key, data=b"same", content_type="video/mp4")
    urls = [await storage.prepare_provider_media_url(key=key, membership=m, authorize=authorized)
            for m in (DEFAULT, other)]
    assert httpx.URL(urls[0]).path != httpx.URL(urls[1]).path
    async with httpx.AsyncClient() as http:
        for url in urls:
            assert httpx.URL(url).path.startswith(f"/{bucket}/")
            assert (await http.get(url)).content == b"same"

        allowed = True

        async def revoked():
            nonlocal allowed
            if not allowed:
                raise PermissionError
            allowed = False

        with pytest.raises(PermissionError):
            await storage.prepare_provider_media_url(key=key, membership=DEFAULT, authorize=revoked)
        assert (await http.get(urls[0])).status_code == 200
        await asyncio.sleep(4)
        assert (await http.get(urls[0])).status_code == 403



@pytest.mark.parametrize("revoke", [False, True])
async def test_worker_signs_only_while_authorized(delivery, runtime, tmp_path, revoke):
    """从画布上传实际视频，交付副本完成后撤权，观察本地提供方实收。"""
    client, bucket = delivery
    preview = await upload_reference(runtime, tmp_path)
    await submit(runtime, preview)
    received = []
    checks = []

    class Policy(SingleUserPermissionPolicy):
        async def access_for(self, principal, project_id):
            if client.list_objects_v2(Bucket=bucket)["KeyCount"]:
                checks.append(project_id)
                if revoke:
                    return ProjectAccess.READ
            return await super().access_for(principal, project_id)

    async def receive(request):
        signed = json.loads(request.content)["contents"][-1]["url"]
        assert httpx.URL(signed).path.startswith(f"/{bucket}/")
        async with httpx.AsyncClient() as http:
            response = await http.get(signed)
            response.raise_for_status()
            received.append(response.content)
        return httpx.Response(200, json={"code": 0, "data": {"id": "controlled"}})

    async with httpx.AsyncClient(transport=httpx.MockTransport(receive)) as http:
        worker = TaskWorker(runtime.sessions, client=http, policy=Policy())
        try:
            await tick(worker)
        finally:
            worker.text_pool.shutdown(wait=False)
    assert runtime.project_id in checks
    assert received == ([] if revoke else [(tmp_path / "input.mp4").read_bytes()])


async def test_real_storage_output_history_and_deletion(monkeypatch):
    """真实上传、分页、读取和删除后，数据库仍保存完整任务及文件历史。"""
    if os.environ.get("JELLYFISH_TEST_STORAGE") != "1":
        pytest.skip("Set JELLYFISH_TEST_STORAGE=1 to test configured storage in an isolated prefix")
    prefix = f"{settings.s3_base_path.strip('/')}/validation/{uuid4().hex}".strip("/")
    monkeypatch.setattr(settings, "s3_base_path", prefix)
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    sessions = TenantAccess(
        await SingleUserIdentityProvider().current(), engine, policy=SingleUserPermissionPolicy(),
    ).sessions()
    keys = ["files/probe-a.txt", "files/probe-b.txt"]
    png = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5S0AAAAASUVORK5CYII=")
    try:
        for key in keys:
            await storage.upload_file(key=key, data=b"isolated storage test", content_type="text/plain")
        first, cursor = await storage.list_files_page(prefix="files/", limit=1)
        assert cursor and [item.key for item in first] == keys[:1]
        second, cursor = await storage.list_files_page(prefix="files/", cursor=cursor, limit=1)
        assert cursor is None and [item.key for item in second] == keys[1:]
        async with sessions.begin() as db:
            service = TaskService(db)
            task = await service.submit(kind="image_generation", snapshot={})
            await service.claim(task.id, worker_id="storage-test")
        key = f"generated/{task.id}/0"
        keys.append(key)
        async with httpx.AsyncClient() as client:
            await store_media_output(sessions, client, task_id=task.id, ordinal=0, kind=task.kind,
                                     authorize=authorized, output=MediaResult(b64_json=base64.b64encode(png).decode()))
        assert await storage.download_file(key=key) == png
        info = await storage.get_file_info(key=key)
        assert info.size == len(png) and info.content_type == "image/png"
        assert (info.extra or {}).get("Metadata", {}).get("sha256")
        async with sessions() as db:
            output = await db.get(TaskOutput, (task.id, 0))
            file_id = output.file_id
            with pytest.raises(HTTPException) as error:
                await delete_file(db, file_id=file_id)
            assert error.value.status_code == 409
            await db.rollback()
        async with sessions.begin() as db:
            await TaskService(db).finish(task.id)
            await delete_file(db, file_id=file_id)
        await FileCleaner(sessions).run_once()
        with pytest.raises(ClientError) as error:
            await storage.get_file_info(key=key)
        assert str(error.value.response["Error"]["Code"]) in {"404", "NoSuchKey", "NotFound"}
        async with sessions() as db:
            assert (await db.get(FileItem, file_id)).deleted_at is not None
            result = await TaskQueries(db).result(task.id)
            assert result.status == "succeeded" and result.outputs[0].deleted
            assert result.outputs[0].file_id == file_id
    finally:
        # 只清理本测试明确创建的对象；不会扫描或删除其他前缀。
        try:
            for key in keys:
                await storage.delete_file(key=key)
        finally:
            await engine.dispose()


async def test_external_provider_copy_is_shared_and_independently_deleted(monkeypatch):
    """同一份内容的并发交付在版本桶中也只产生一次写入。"""
    if os.environ.get("JELLYFISH_TEST_STORAGE") != "1":
        pytest.skip("Set JELLYFISH_TEST_STORAGE=1 to test configured storage in an isolated bucket")
    endpoint = httpx.URL(settings.s3_endpoint_url or "")
    if endpoint.host not in {"localhost", "127.0.0.1", "::1"}:
        pytest.skip("External-copy integration requires isolated local S3")
    prefix = f"validation/{uuid4().hex}"
    target_bucket = f"kling-validation-{uuid4().hex}"
    monkeypatch.setattr(settings, "s3_base_path", prefix)
    monkeypatch.setattr(settings, "s3_addressing_style", "path")
    for name, value in {
        "bucket_name": target_bucket, "endpoint_url": str(endpoint), "region_name": settings.s3_region_name,
        "access_key_id": settings.s3_access_key_id, "secret_access_key": settings.s3_secret_access_key,
        "addressing_style": "path", "base_path": prefix,
    }.items():
        configured = SecretStr(value or "") if name == "secret_access_key" else value or ""
        monkeypatch.setattr(settings, f"s3_external_{name}", configured)
    monkeypatch.setattr(storage, "_require_provider_endpoint", lambda _: None)
    client = storage._build_s3_client()
    client.create_bucket(Bucket=target_bucket)
    first, renamed = "files/clip.mp4", "files/renamed.mp4"
    payload = b"abc"
    changed = b"abcd"
    expected = f"{prefix}/provider-references/v1/sha256/ba/ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad.mp4"
    try:
        client.put_bucket_versioning(Bucket=target_bucket, VersioningConfiguration={"Status": "Enabled"})
        await storage.upload_file(key=first, data=payload, content_type="video/mp4")
        await storage.upload_file(key=renamed, data=payload, content_type="application/octet-stream")
        left, right = await asyncio.gather(*(storage.prepare_provider_media_url(membership=DEFAULT, authorize=authorized, key=k, content_type="video/mp4") for k in (first, renamed)))
        assert httpx.URL(left).path == httpx.URL(right).path == f"/{target_bucket}/{expected}"
        versions = client.list_object_versions(Bucket=target_bucket).get("Versions", [])
        assert [v["Key"] for v in versions] == [expected]
        assert httpx.URL(left).params["X-Amz-Expires"] == "3600"
        async with httpx.AsyncClient() as http:
            response = await http.get(left)
            assert response.status_code == 200
            assert response.content == payload
            assert response.headers["content-type"] == "video/mp4"
            await storage.delete_file(key=first)
            assert (await http.get(left)).content == payload
            client.delete_object(Bucket=target_bucket, Key=expected)
            assert await storage.download_file(key=renamed) == payload
            assert (await http.get(await storage.prepare_provider_media_url(membership=DEFAULT, authorize=authorized, key=renamed, content_type="video/mp4"))).content == payload
            await storage.upload_file(key=renamed, data=changed, content_type="video/mp4")
            changed_url = await storage.prepare_provider_media_url(membership=DEFAULT, authorize=authorized, key=renamed, content_type="video/mp4")
            assert httpx.URL(changed_url).path != httpx.URL(left).path
            assert (await http.get(changed_url)).content == changed
            assert (await http.get(left)).content == payload
            client.put_object(Bucket=target_bucket, Key=expected, Body=b"bad", ContentType="video/mp4",
                              Metadata={"sha256": expected.split("/")[-1].split(".")[0]})
            await storage.upload_file(key=first, data=payload, content_type="video/mp4")
            with pytest.raises(StorageFailure, match="副本"):
                await storage.prepare_provider_media_url(membership=DEFAULT, authorize=authorized, key=first)
    finally:
        for key in (first, renamed):
            await storage.delete_file(key=key)
        versions = client.list_object_versions(Bucket=target_bucket)
        for item in versions.get("Versions", []) + versions.get("DeleteMarkers", []):
            client.delete_object(Bucket=target_bucket, Key=item["Key"], VersionId=item["VersionId"])
        client.delete_bucket(Bucket=target_bucket)


@pytest.mark.parametrize("withdraw", [False, True])
async def test_project_image_redirect_checks_actual_grant(delivery, asset_api, withdraw):
    """项目图片经真实回环提供方和 MinIO。跳转不继承上一次领取时的资格。"""
    from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
    from threading import Thread
    from app.models.llm import Provider
    from tests.test_asset_task_access import image_path, BODY, KEY

    client, grant, sessions = asset_api
    requests = []
    png = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5S0AAAAASUVORK5CYII=")

    class ProviderHandler(BaseHTTPRequestHandler):
        def do_POST(self):
            requests.append((self.path, json.loads(self.rfile.read(int(self.headers["Content-Length"])))))
            self.send_response(200)
            self.end_headers()
            self.wfile.write(json.dumps({"data": [{"url": endpoint + "/location"}]}).encode())

        def do_GET(self):
            requests.append((self.path, None))
            if self.path == "/location":
                if withdraw:
                    grant.level = ProjectAccess.READ
                self.send_response(302)
                self.send_header("Location", "/image")
                self.end_headers()
            else:
                self.send_response(200)
                self.send_header("Content-Type", "image/png")
                self.end_headers()
                self.wfile.write(png)

    with ThreadingHTTPServer(("127.0.0.1", 0), ProviderHandler) as server:
        endpoint = f"http://127.0.0.1:{server.server_port}"
        async with sessions.begin() as db:
            (await db.get(Provider, "provider")).base_url = endpoint
        path = await image_path(client, "actor", "home")
        accepted = await client.post(path, json=BODY, headers=KEY)
        assert accepted.status_code == 201, accepted.text
        task_id = accepted.json()["data"]["task_id"]
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        async with httpx.AsyncClient(trust_env=False) as transport:
            worker = TaskWorker(sessions, client=transport, policy=grant)
            try:
                await tick(worker)
                grant.level = ProjectAccess.OPERATE
                await tick(worker)
            finally:
                worker.text_pool.shutdown(wait=False)
                await asyncio.to_thread(server.shutdown)
                thread.join()
    assert [req[0] for req in requests] == ["/images/generations", "/location"] + ([] if withdraw else ["/image"])
    assert requests[0][1]["prompt"] == BODY["execution_prompt"]
    result = (await client.get(f"/api/v1/film/tasks/{task_id}/result")).json()["data"]
    images = (await client.get("/api/v1/studio/entities/actor/asset/images")).json()["data"]["items"]
    if withdraw:
        assert result["status"] == "failed" and not result["outputs"]
        assert not images[0]["file_id"]
    else:
        assert result["status"] == "succeeded", result
        file_id = result["outputs"][0]["file_id"]
        assert images[0]["file_id"] == file_id
        assert (await client.get(f"/api/v1/studio/files/{file_id}/download")).content == png
        replay = await client.post(path, json=BODY, headers=KEY)
        assert replay.json()["data"]["task_id"] == task_id and replay.json()["data"]["reused"]
