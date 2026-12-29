"""文件删除经原有 HTTP 入口和 Worker 清理入口的回归。"""

from io import BytesIO

import httpx
import pytest
from botocore.exceptions import ClientError
from sqlalchemy import event
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.orm import Session

from app.config import settings
from app.core import storage
from app.core.db import Base
from app.dependencies import get_db
from app.main import app
from app.models.studio import FileItem, FileUsage, Project
from app.services.file_cleanup import FileCleaner


class DeletionS3:
    """用实际 SDK 请求形状模拟幂等删除及暂时失败。"""

    def __init__(self):
        self.objects = {"test/files/original.png": b"original", "test/files/thumbnail.png": b"thumbnail"}
        self.deletes = []
        self.failing_key = None
        self.offline = False

    def get_object(self, *, Bucket, Key):
        assert Bucket == "test-bucket"
        return {"Body": BytesIO(self.objects[Key])}

    def head_object(self, *, Bucket, Key):
        assert Bucket == "test-bucket"
        if self.offline or Key not in self.objects:
            raise ClientError({"Error": {"Code": "404"}}, "HeadObject")
        return {"ContentLength": len(self.objects[Key])}

    def list_objects_v2(self, *, Bucket, Prefix, MaxKeys):
        assert Bucket == "test-bucket"
        if self.offline:
            raise ClientError({"Error": {"Code": "NoSuchBucket"}}, "ListObjectsV2")
        return {"Contents": [{"Key": key} for key in self.objects if key.startswith(Prefix)][:MaxKeys]}

    def delete_object(self, *, Bucket, Key):
        assert Bucket == "test-bucket"
        self.deletes.append(Key)
        if Key == self.failing_key:
            raise ClientError({"Error": {"Code": "ServiceUnavailable"}}, "DeleteObject")
        self.objects.pop(Key, None)


@pytest.mark.asyncio
@pytest.mark.parametrize("failure", ["original", "thumbnail", "journal"])
async def test_retention_and_requested_deletion_survive_worker_failures(tmp_path, monkeypatch, failure):
    """释放保留保留字节，删除申请由 Worker 清理，失败的操作在下轮恢复。"""
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'deletion.db'}")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    async with sessions.begin() as db:
        db.add_all([
            Project(tenant_id="default", id="retained-project", name="保留项目", style="真人都市"),
            FileItem(tenant_id="default", id="file", name="原件", type="image", storage_key="files/original.png",
                     thumbnail_key="files/thumbnail.png"),
        ])
        await db.flush()
        db.add(FileUsage(file_id="file", project_id="retained-project", usage_kind="generation_upload"))

    async def database():
        async with sessions.begin() as db:
            yield db

    def fail_commit(_session):
        if backend.deletes:
            raise RuntimeError("temporary database failure")

    backend = DeletionS3()
    monkeypatch.setattr(settings, "s3_bucket_name", "test-bucket")
    monkeypatch.setattr(settings, "s3_base_path", "test")
    monkeypatch.setattr(settings, "s3_orphan_cleanup_scope", None)
    monkeypatch.setattr(storage, "_build_s3_client", lambda: backend)
    monkeypatch.setitem(app.dependency_overrides, get_db, database)
    path = "/api/v1/studio/files/file"
    original, thumbnail = list(backend.objects)
    try:
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            # 派生缩略图不能作为第二个文件列出，未知大小也不能按零字节参与筛选。
            directory = path.rsplit("/", 1)[0]
            listing = (await client.get(directory)).json()["data"]
            assert [item["id"] for item in listing["items"]] == ["file"]
            assert "size_bytes" not in listing["items"][0]
            for query in ({"min_size_bytes": 0}, {"max_size_bytes": 0}):
                assert (await client.get(directory, params=query)).json()["data"]["items"] == []
            assert (await client.get(f"{path}/thumbnail")).content == b"thumbnail"
            missing = await client.delete("/api/v1/studio/files/missing")
            assert missing.status_code == 200
            assert missing.json() == {"code": 200, "message": "success", "data": None, "meta": {"accepted": False}}
            assert (await client.delete(path)).status_code == 409
            release = await client.delete(f"{path}/upload-retention", params={"project_id": "retained-project"})
            assert release.status_code == 200
            assert (await client.get(f"{path}/download")).content == b"original"
            assert set(backend.objects) == {original, thumbnail}

            response = await client.delete(path)
            assert response.status_code == 200
            assert (await client.get(f"{path}/download")).status_code == 410
            assert (await client.get(f"{path}/thumbnail")).status_code == 410
            assert backend.deletes == []

            cleaner = FileCleaner(sessions)
            backend.offline = True
            for _ in range(2):
                await cleaner.run_once()
                detail = (await client.get(path)).json()["data"]
                assert detail["deletion_status"] == "pending"
                assert detail["delete_storage_failed"]
                assert "test-bucket" not in str(detail)
                failures = directory + "/deletion/failures"
                result = (await client.get(failures)).json()["data"]
                assert [(item["id"], item["name"]) for item in result["items"]] == [("file", "原件")]
                assert (await client.get(failures, params={"page": 0})).status_code == 422
                assert (await client.get(directory)).json()["data"]["items"] == []
                assert backend.deletes == []
            backend.offline = False
            if failure == "journal":
                event.listen(Session, "before_commit", fail_commit)
                try:
                    await cleaner.run_once()
                finally:
                    event.remove(Session, "before_commit", fail_commit)
            else:
                backend.failing_key = f"test/files/{failure}.png"
                await cleaner.run_once()
                backend.failing_key = None
            assert backend.deletes == [original, thumbnail]
            retry = [] if failure == "journal" else [f"test/files/{failure}.png"]
            assert list(backend.objects) == retry
            assert (await client.get(path)).json()["data"]["deletion_status"] == "pending"

            await cleaner.run_once()
            assert backend.deletes == [original, thumbnail, *retry]
            assert not backend.objects
            completed = backend.deletes.copy()
            await cleaner.run_once()
            assert backend.deletes == completed
            history = (await client.get(path)).json()["data"]
            assert not history["delete_storage_failed"]
            assert (await client.get(failures)).json()["data"]["items"] == []
            assert history["id"] == "file" and history["deleted"] and history["usages"] == []
    finally:
        await engine.dispose()
