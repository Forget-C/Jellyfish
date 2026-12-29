"""正式文件路由的查询、更新与存储诊断回归。"""

from datetime import datetime

import httpx
import pytest
import pytest_asyncio
from sqlalchemy import event
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.config import settings
from app.core import storage
from app.core.db import Base
from app.dependencies import get_db
from app.main import app
from app.models.studio import Chapter, FileItem, FileUsage, Project


@pytest_asyncio.fixture
async def catalog(tmp_path, monkeypatch):
    """经已提交的隔离记录启动文件 API。"""
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'catalog.db'}")

    @event.listens_for(engine.sync_engine, "connect")
    def _enable_foreign_keys(connection, _):
        cursor = connection.cursor()
        try:
            cursor.execute("PRAGMA foreign_keys=ON")
        finally:
            cursor.close()

    sessions = async_sessionmaker(engine, expire_on_commit=False)
    try:
        async with engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
        async with sessions.begin() as db:
            db.add(Project(tenant_id="default", id="project", name="项目", style="真人都市"))
            db.add_all([
                Chapter(id="first", project_id="project", index=1, title="第一章"),
                Chapter(id="second", project_id="project", index=2, title="第二章"),
                FileItem(tenant_id="default", id="hero", name="Hero", type="image", storage_key="files/hero.png", tags=["poster"]),
                FileItem(tenant_id="default", id="other", name="Other", type="image", storage_key="files/other.png",
                         thumbnail_key="previews/other.webp"),
                FileItem(tenant_id="default", id="clip", name="Clip", type="video", storage_key="files/clip.mp4"),
                FileItem(tenant_id="default", id="deleted", name="Deleted", type="image", storage_key="files/deleted.png",
                         thumbnail_key="previews/deleted.webp", delete_requested_at=datetime(2026, 1, 1)),
            ])
            await db.flush()
            db.add_all([
                FileUsage(file_id="other", project_id="project", chapter_id="first", usage_kind="upload"),
                FileUsage(file_id="clip", project_id="project", chapter_id="first", usage_kind="upload"),
            ])

        async def database():
            async with sessions.begin() as db:
                yield db

        monkeypatch.setitem(app.dependency_overrides, get_db, database)
        monkeypatch.setattr(settings, "s3_bucket_name", "catalog-test")
        monkeypatch.setattr(settings, "s3_base_path", "/assets/")
        monkeypatch.setattr(settings, "s3_public_base_url", "https://cdn.example")
        transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
        async with httpx.AsyncClient(transport=transport, base_url="http://test/api/v1/studio/") as client:
            yield client
    finally:
        await engine.dispose()


@pytest.mark.asyncio
async def test_catalog_preserves_filters_pagination_previews_and_patch(catalog):
    """查询和更新仍返回原文件身份、已登记用途与可用预览。"""
    response = await catalog.get("files", params={"order": "name", "is_desc": True, "page_size": 1})
    assert response.status_code == 200, response.text
    page = response.json()["data"]
    assert page["pagination"] == {"page": 1, "page_size": 1, "total": 3, "max_page": 3}
    assert [(item["id"], item["thumbnail"]) for item in page["items"]] == [
        ("other", "/api/v1/studio/files/other/thumbnail"),
    ]
    response = await catalog.get("files", params={"q": " Hero ", "file_type": "image"})
    assert [(item["id"], item["thumbnail"]) for item in response.json()["data"]["items"]] == [
        ("hero", "/api/v1/studio/files/hero/download"),
    ]
    scoped = {"project_id": "project", "chapter_title": " 第一章 ", "file_type": "image", "order": "name"}
    response = await catalog.get("files", params=scoped)
    assert [item["id"] for item in response.json()["data"]["items"]] == ["other"]

    usage = {"project_id": "project", "chapter_id": "first", "usage_kind": "asset_image", "source_ref": "slot"}
    response = await catalog.patch("files/hero", json={"name": "Changed", "tags": [], "usage": usage})
    assert response.status_code == 200, response.text
    assert response.json() == {
        "code": 200, "message": "success", "meta": None,
        "data": {"id": "hero", "type": "image", "name": "Changed", "tags": [],
                 "thumbnail": "/api/v1/studio/files/hero/download", "deleted": False},
    }
    usage["chapter_id"] = "second"
    assert (await catalog.patch("files/hero", json={"usage": usage})).status_code == 200
    detail = (await catalog.get("files/hero")).json()["data"]
    assert (detail["name"], detail["tags"], detail["deleted"]) == ("Changed", [], False)
    assert [(entry["source_ref"], entry["chapter_id"]) for entry in detail["usages"]] == [("slot", "second")]
    deleted = (await catalog.get("files/deleted")).json()["data"]
    assert (deleted["name"], deleted["deleted"], deleted["thumbnail"]) == ("Deleted", True, "")
    assert (await catalog.patch("files/deleted", json={"name": "Unavailable"})).status_code == 410
    missing = await catalog.get("files/missing")
    assert missing.status_code == 404
    assert missing.json() == {"code": 404, "message": "File not found", "data": None, "meta": None}


@pytest.mark.asyncio
async def test_patch_rolls_back_when_usage_cannot_be_recorded(catalog):
    """用途登记失败时，文件变更与用途都应回滚。"""
    response = await catalog.patch("files/hero", json={
        "name": "Uncommitted",
        "usage": {"project_id": "missing-project", "usage_kind": "asset_image", "source_ref": "slot"},
    })
    assert response.status_code == 404
    detail = (await catalog.get("files/hero")).json()["data"]
    assert (detail["name"], detail["usages"]) == ("Hero", [])


@pytest.mark.asyncio
async def test_storage_diagnostics_preserve_the_prefixed_key(catalog, monkeypatch):
    """诊断响应显示配置前缀，存储请求中的前缀仅应用一次。"""
    class DiagnosticS3:
        def head_object(self, *, Bucket, Key):
            assert (Bucket, Key) == ("catalog-test", "assets/files/hero.png")
            return {"ContentLength": 12, "ContentType": "image/png", "ETag": '"etag"'}

    monkeypatch.setattr(storage, "_build_s3_client", DiagnosticS3)
    response = await catalog.get("files/hero/storage-info")
    assert response.status_code == 200, response.text
    assert response.json()["data"] == {
        "key": "assets/files/hero.png", "url": "https://cdn.example/assets/files/hero.png",
        "size": 12, "content_type": "image/png", "etag": '"etag"',
    }
    assert (await catalog.get("files/deleted/storage-info")).status_code == 410
    assert (await catalog.get("files/missing/storage-info")).status_code == 404


@pytest.mark.asyncio
async def test_thumbnail_reads_registered_preview_only_while_project_is_visible(catalog, monkeypatch):
    """目录里的旧派生图只可沿当前可读项目取得，不能通过参数另选对象。"""
    from io import BytesIO

    from app.api.identity import current_principal
    from app.api.permissions import get_permission_policy
    from tests.test_file_access_api import Members

    class PreviewS3:
        def get_object(self, *, Bucket, Key):
            assert (Bucket, Key) == ("catalog-test", "assets/previews/other.webp")
            return {"Body": BytesIO(b"preview")}

    monkeypatch.setattr(storage, "_build_s3_client", PreviewS3)
    member = Members()
    member.tenant = "default"
    member.user = "reader"
    member.read.add("project")
    monkeypatch.setitem(app.dependency_overrides, current_principal, member.current)
    monkeypatch.setitem(app.dependency_overrides, get_permission_policy, lambda: member)
    path = "http://test" + (await catalog.get("files/other")).json()["data"]["thumbnail"]
    preview = await catalog.get(path, params={"key": "files/hero.png"})
    assert (preview.status_code, preview.content) == (200, b"preview")
    assert preview.headers["content-type"] == "image/webp"
    assert "no-store" in preview.headers["cache-control"]
    assert "previews" not in str(preview.headers)
    assert (await catalog.get("files/other/storage-info")).status_code == 403
    assert (await catalog.get("files/clip/thumbnail")).status_code == 404
    member.read.clear()
    assert (await catalog.get(path)).status_code == 404


@pytest.mark.asyncio
async def test_hidden_report_blocks_catalog_and_cross_page_selection(catalog):
    from app.models.generation_canvas import CanvasCheckReport, GenerationCanvas

    async def matches():
        params = {"usage_status": "unused", "q": "Clip"}
        for project in ({}, {"project_id": "project"}):
            page = (await catalog.get("files", params=params | project)).json()["data"]
            selection = (await catalog.get("files/selection", params=params | project)).json()["data"]
            assert [item["id"] for item in page["items"]] == selection
        return selection

    assert await matches() == ["clip"]
    async for db in app.dependency_overrides[get_db]():
        db.add(Project(tenant_id="default", id="other-project", name="其他项目", style="真人都市"))
        await db.flush()
        db.add(GenerationCanvas(tenant_id="default", id="elsewhere", kind="scene", project_id="other-project", document={}))
        await db.flush()
        db.add(CanvasCheckReport(id="outside", canvas_id="elsewhere", check_card_id="review",
                                 created_at=datetime(2026, 1, 1), report={"product": {"file_id": "clip"}}))
    detail = (await catalog.get("files/clip")).json()["data"]
    assert detail["usage_status"] == "unknown"
    assert await matches() == []
    async for db in app.dependency_overrides[get_db]():
        await db.delete(await db.get(CanvasCheckReport, "outside"))
    assert await matches() == ["clip"]


@pytest.mark.asyncio
async def test_skipped_draft_is_rejected_on_original_receipt(catalog):
    batch_id = "19d70f08-886d-4a1e-9848-08a14b8f5a35"
    batches = "files/deletion/batches"
    manifest = batches + "/" + batch_id
    version = (await catalog.get("files/clip")).json()["data"]["batch_revision"]
    assert (await catalog.post(manifest, json={"revisions": {"clip": version, "other": version}})).status_code == 200
    assert (await catalog.post(manifest + "/skip/hero")).status_code == 409
    assert (await catalog.post(manifest + "/skip/clip")).status_code == 200
    assert (await catalog.delete("files/clip", params={"batch_id": batch_id, "batch_revision": version,
                                                        "project_id": "project"})).status_code == 409
    receipt = (await catalog.get(batches, params={"batch_id": batch_id})).json()["data"]
    assert receipt["results"] == {"clip": "rejected", "other": "unknown"}
    assert not (await catalog.get("files/clip")).json()["data"]["deleted"]


@pytest.mark.asyncio
async def test_unidentified_delete_is_no_proof_of_acceptance(catalog):
    for file_id in ("deleted", "missing"):
        response = await catalog.delete("files/" + file_id)
        assert response.status_code == 200 and response.json()["meta"] == {"accepted": False}
        stale = await catalog.delete("files/" + file_id, params={"project_id": "project", "confirmed_revision": "old"})
        assert stale.status_code in {404, 409}
