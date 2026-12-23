"""文件路由经真实数据库和 S3 请求边界的兼容性回归。"""

from io import BytesIO

import httpx
import pytest
from botocore.exceptions import ClientError
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.config import settings
from app.core import storage
from app.core.db import Base
from app.dependencies import get_db
from app.main import app
from app.models.studio import FileItem, Project


class MemoryS3:
    """在 SDK 请求边界保存字节，可模拟对象缺失或读取失败。"""

    def __init__(self):
        self.objects = {}
        self.read_error = None

    def upload_fileobj(self, data, bucket, key, ExtraArgs):
        assert bucket == "file-api-test"
        assert ExtraArgs == {"ContentType": "video/mp4"}
        self.objects[key] = data.read()

    def get_object(self, *, Bucket, Key):
        assert Bucket == "file-api-test"
        if self.read_error or Key not in self.objects:
            raise ClientError({"Error": {"Code": self.read_error or "NoSuchKey"}}, "GetObject")
        return {"Body": BytesIO(self.objects[Key])}


@pytest.mark.asyncio
async def test_upload_and_download_keep_identity_ranges_and_storage_error_responses(tmp_path, monkeypatch):
    """有前缀的 S3 命名空间下，经正常文件路由验证已有 HTTP 行为。"""
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'files.db'}")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    async with sessions.begin() as db:
        db.add(Project(tenant_id="default", id="files-project", name="文件项目", style="真人都市"))

    async def database():
        async with sessions.begin() as db:
            yield db

    backend = MemoryS3()
    monkeypatch.setattr(settings, "s3_bucket_name", "file-api-test")
    monkeypatch.setattr(settings, "s3_base_path", "/space/media/")
    monkeypatch.setattr(storage, "_build_s3_client", lambda: backend)
    monkeypatch.setitem(app.dependency_overrides, get_db, database)
    path = "/api/v1/studio/files"
    data = b"0123456789"
    try:
        transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            response = await client.post(
                f"{path}/upload",
                files={"file": ("clip.MP4", data, "video/mp4")},
                data={
                    "project_id": "files-project",
                    "usage_kind": "generation_upload",
                    "source_ref": "upload-test",
                },
            )
            assert response.status_code == 201, response.text
            file = response.json()["data"]
            file_id = file["id"]
            assert len(file_id) == 32
            assert (file["name"], file["type"]) == ("clip", "video")
            assert backend.objects == {f"space/media/files/{file_id}.mp4": data}
            detail = (await client.get(f"{path}/{file_id}")).json()["data"]
            assert [use["source_ref"] for use in detail["usages"]] == ["upload-test"]
            assert (detail["width"], detail["height"]) == (None, None)
            async with sessions.begin() as db:
                item = await db.get(FileItem, file_id)
                item.width, item.height = 1920, 1080
            detail = (await client.get(f"{path}/{file_id}")).json()["data"]
            assert (detail["width"], detail["height"]) == (1920, 1080)
            download = f"{path}/{file_id}/download"
            response = await client.get(download)
            assert (response.status_code, response.content) == (200, data)
            assert response.headers["content-type"] == "video/mp4"
            assert response.headers["accept-ranges"] == "bytes"
            assert response.headers["content-length"] == "10"
            assert response.headers["content-disposition"] == f"attachment; filename*=UTF-8''{file_id}.mp4"
            for header, expected, content_range in [
                ("bytes=2-5", b"2345", "bytes 2-5/10"),
                ("bytes=7-", b"789", "bytes 7-9/10"),
                ("bytes=-3", b"789", "bytes 7-9/10"),
                ("bytes=0-999", data, "bytes 0-9/10"),
            ]:
                response = await client.get(download, headers={"Range": header})
                assert (response.status_code, response.content) == (206, expected)
                assert response.headers["content-range"] == content_range
                assert response.headers["content-length"] == str(len(expected))
            for header in ("bytes=10-", "bytes=-0", "bytes=5-2", "bytes=-", "bytes=0-1,4-5"):
                response = await client.get(download, headers={"Range": header})
                assert response.status_code == 416
                assert response.headers["content-range"] == "bytes */10"
                assert "byte range" in response.json()["message"].lower()
            backend.read_error = "AccessDenied"
            assert (await client.get(download)).status_code == 500
            backend.read_error = None
            backend.objects.clear()
            response = await client.get(download)
            assert response.status_code == 404
            assert response.json()["message"] == "File content not found"
            assert (await client.get(f"{path}/{file_id}")).status_code == 200
            assert (await client.delete(f"{path}/{file_id}/upload-retention", params={"project_id": "files-project"})).status_code == 200
            assert (await client.delete(f"{path}/{file_id}")).status_code == 200
            assert (await client.get(download)).status_code == 410
    finally:
        await engine.dispose()
