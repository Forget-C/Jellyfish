"""文件清理的重试、历史保留、分页范围和事务边界。"""

from datetime import UTC, datetime, timedelta
from hashlib import sha256
import json
import logging

import pytest
from sqlalchemy import event
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.config import settings
from app.core import storage
from app.core.db import Base
from app.models.studio_prompts_files_timeline import FileItem
from app.services.file_cleanup import FileCleaner, orphan_cleanup_scope
from app.services.task_service import TaskService, utcnow


@pytest.mark.asyncio
async def test_cleanup_retries_preserves_rows_and_skips_active_objects(tmp_path, monkeypatch, caplog):
    """失败删除不饿死下一批，存储 I/O 无事务，注册对象和活动生成对象保留。"""
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'owned.sqlite'}")
    monkeypatch.setattr(settings, "s3_endpoint_url", "https://storage.example.test")
    monkeypatch.setattr(settings, "s3_bucket_name", "test-owned")
    monkeypatch.setattr(settings, "s3_base_path", "validation/owned")
    monkeypatch.setattr(settings, "s3_orphan_cleanup_scope", orphan_cleanup_scope(engine.url))
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    transactions = 0

    def begin(connection):
        """追踪数据库实际事务。"""
        nonlocal transactions
        transactions += 1

    def end(connection):
        """提交与回滚都释放事务。"""
        nonlocal transactions
        transactions -= 1

    event.listen(engine.sync_engine, "begin", begin)
    event.listen(engine.sync_engine, "commit", end)
    event.listen(engine.sync_engine, "rollback", end)
    caplog.set_level(logging.INFO)
    deleted = []
    failure = True
    now = datetime.now(UTC)

    def obj(key, *, age=2):
        """构造不同年龄的存储对象。"""
        return storage.StoredFileInfo(key=key, url="unused", extra={"LastModified": now - timedelta(days=age)})

    async def delete(*, key):
        """模拟一次网络失败，其他对象仍可继续删除。"""
        assert transactions == 0
        if key == "files/delete-fails" or (key == "files/a" and failure):
            raise RuntimeError("temporary error")
        deleted.append(key)

    pages = {}
    seen = []

    async def list_page(*, prefix, cursor, limit):
        """返回受控分页，不连接真实对象存储。"""
        assert transactions == 0
        if (limit == 1 or cursor == "neighbor") and prefix in deleted:
            if prefix == "files/a":
                return ([obj("files/a.b")], None) if cursor else ([obj("files/a.a")], "neighbor")
            return [], None
        seen.append((prefix, cursor))
        return pages[(prefix, cursor)]

    async def info(*, key):
        assert transactions == 0
        return storage.StoredFileInfo(key=key, url="unused")

    monkeypatch.setattr(storage, "get_file_info", info)
    monkeypatch.setattr(storage, "delete_file", delete)
    monkeypatch.setattr(storage, "list_files_page", list_page)
    try:
        from tests.support.tenant import business_sessions
        async with (await business_sessions(engine))() as db:
            db.add_all([
                FileItem(tenant_id="default", id="a", name="a", type="image", storage_key="files/a", delete_requested_at=utcnow()),
                FileItem(tenant_id="default", id="b", name="b", type="image", storage_key="files/b", thumbnail_key="files/thumb-b", delete_requested_at=utcnow()),
                FileItem(tenant_id="default", id="saved", name="saved", type="image", storage_key="files/saved", thumbnail_key="files/thumb-saved"),
            ])
            active = await TaskService(db).submit(kind="video_generation", execution_mode="remote", snapshot={})
            await TaskService(db).claim(active.id, worker_id="worker")
            await db.commit()
        pages.update({
            ("files/", None): ([obj("files/saved"), obj("files/thumb-saved"), obj("files/new", age=0)], "page-2"),
            ("files/", "page-2"): ([obj("files/orphan"), obj("files/delete-fails")], None),
            ("generated/", None): ([obj(f"generated/{active.id}/0"), obj("generated/missing/0")], None),
        })
        cleaner = FileCleaner(sessions, batch_size=1, worker_id="test-worker")
        await cleaner.run_once()
        assert deleted == []
        await cleaner.run_once()
        assert set(deleted) == {"files/b", "files/thumb-b", "files/orphan"}
        await cleaner.run_once()
        assert "generated/missing/0" in deleted
        assert f"generated/{active.id}/0" not in deleted
        assert seen[:3] == [("files/", None), ("files/", "page-2"), ("generated/", None)]
        failure = False
        await cleaner.run_once()
        async with sessions() as db:
            assert (await db.get(FileItem, "a")).deleted_at is not None
            assert (await db.get(FileItem, "b")).deleted_at is not None
            assert (await db.get(FileItem, "saved")).deleted_at is None
        assert "files/a" in deleted
        audited = [
            json.loads(record.getMessage().partition(" ")[2]) for record in caplog.records
            if record.getMessage().startswith("orphan_object_deleted ")
        ]
        assert [row["object_key"] for row in audited] == ["files/orphan", "generated/missing/0"]
        for row in audited:
            assert row["bucket"] == "test-owned" and row["prefix"] == "validation/owned"
            assert row["worker_id"] == "test-worker"
            assert row["endpoint_host"] == "storage.example.test"
            assert row["endpoint_port"] == 443
            assert row["reason"] == "unregistered_object_past_grace_period"
            assert datetime.fromisoformat(row["at"]).utcoffset() == timedelta(0)
    finally:
        await engine.dispose()


@pytest.mark.asyncio
async def test_authorized_worker_pages_and_deletes_with_the_same_physical_prefix(tmp_path, monkeypatch):
    """分页结果可直接核对登记并删除，不重复添加 S3 前缀。"""
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'prefixed.sqlite'}")
    monkeypatch.setattr(settings, "s3_endpoint_url", "https://storage.example.test")
    monkeypatch.setattr(settings, "s3_bucket_name", "bucket")
    monkeypatch.setattr(settings, "s3_base_path", "/app/")
    # 使用升级前的部署指纹，旧授权只可遍历原有目录。
    legacy = ("sqlite", None, None, str((tmp_path / "prefixed.sqlite").resolve()),
              "https://storage.example.test", settings.s3_region_name, settings.s3_addressing_style,
              "bucket", "app")
    monkeypatch.setattr(settings, "s3_orphan_cleanup_scope", sha256(json.dumps(legacy).encode()).hexdigest())
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    sessions = async_sessionmaker(engine)
    requests = []
    old = datetime.now(UTC) - timedelta(days=2)

    class Client:
        """在 S3 请求边界提供物理 key、修改时间和分页游标。"""

        def list_objects_v2(self, **kwargs):
            requests.append(kwargs)
            if kwargs.get("ContinuationToken") == "second-page":
                return {"Contents": [
                    {"Key": "app/files/orphan", "LastModified": old},
                    {"Key": "app/files/unknown-age"},
                ]}
            return {
                "Contents": [
                    {"Key": "app/files/saved", "LastModified": old},
                    {"Key": "app/files/thumbnail", "LastModified": old},
                ],
                "IsTruncated": True, "NextContinuationToken": "second-page",
            }

        def delete_object(self, **kwargs):
            requests.append(kwargs)

    monkeypatch.setattr(storage, "_build_s3_client", Client)
    try:
        async with sessions.begin() as db:
            db.add(FileItem(
                tenant_id="default", id="saved", name="saved", type="image",
                storage_key="files/saved", thumbnail_key="files/thumbnail",
            ))
        cleaner = FileCleaner(sessions, batch_size=2)
        await cleaner.run_once()
        await cleaner.run_once()
        assert requests == [
            {"Bucket": "bucket", "Prefix": "app/files/", "MaxKeys": 2},
            {"Bucket": "bucket", "Prefix": "app/files/", "MaxKeys": 2, "ContinuationToken": "second-page"},
            {"Bucket": "bucket", "Key": "app/files/orphan"},
        ]
    finally:
        await engine.dispose()


@pytest.mark.asyncio
async def test_worker_cleanup_does_not_overlap_or_consume_generation_slots(monkeypatch):
    """慢速文件清理只占一个独立后台操作，不能累计任务或占用生成配额。"""
    import asyncio
    from app.task_worker import TaskWorker

    worker = TaskWorker()
    started = asyncio.Event()
    release = asyncio.Event()
    calls = 0

    async def clean():
        """挂起模拟慢速对象存储。"""
        nonlocal calls
        calls += 1
        started.set()
        await release.wait()

    monkeypatch.setattr(worker.cleaner, "run_once", clean)
    try:
        worker._schedule_cleanup()
        await started.wait()
        original = worker.maintenance
        worker.next_cleanup_at = 0
        worker._schedule_cleanup()
        assert worker.maintenance is original and calls == 1
        assert not worker.jobs and not worker.phases
        release.set()
        await original
        worker._schedule_cleanup()
        await worker.maintenance
        assert calls == 2
    finally:
        worker.text_pool.shutdown(wait=False, cancel_futures=True)


@pytest.mark.asyncio
@pytest.mark.parametrize("scope_state", [
    "unconfigured", "other_database", "other_prefix", "implicit_endpoint", "database_options",
    "tenant_changed", "other_bucket",
])
async def test_unverified_scope_skips_orphan_scan_but_processes_requested_delete(tmp_path, monkeypatch, scope_state):
    monkeypatch.setattr(settings, "s3_endpoint_url", "https://storage.example.test")
    monkeypatch.setattr(settings, "s3_bucket_name", "shared")
    monkeypatch.setattr(settings, "s3_base_path", "development")
    db_url = f"sqlite+aiosqlite:///{tmp_path / 'worker.sqlite'}"
    engine = create_async_engine(db_url + ("?timeout=1" if scope_state == "database_options" else ""))
    authorization = ""
    if scope_state == "tenant_changed":
        authorization = orphan_cleanup_scope(engine.url, tenant_id="first").replace("first:", "second:")
    if scope_state == "other_bucket":
        authorization = orphan_cleanup_scope(engine.url)
        monkeypatch.setattr(settings, "s3_bucket_name", "other")
    if scope_state == "other_database":
        authorization = orphan_cleanup_scope(engine.url.set(database=str(tmp_path / "other.sqlite")))
    if scope_state == "implicit_endpoint":
        authorization = orphan_cleanup_scope(engine.url)
        monkeypatch.setattr(settings, "s3_endpoint_url", None)
    if scope_state == "database_options":
        authorization = orphan_cleanup_scope(engine.url.set(query={}))
    if scope_state == "other_prefix":
        authorization = orphan_cleanup_scope(engine.url)
        monkeypatch.setattr(settings, "s3_base_path", "other")
    monkeypatch.setattr(settings, "s3_orphan_cleanup_scope", authorization)
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    deleted = []

    async def delete(*, key):
        deleted.append(key)

    async def list_page(**_kwargs):
        # 只能在 DELETE 后核实已受理的单个键，禁止孤儿扫描。
        assert _kwargs == {"prefix": "files/requested", "cursor": None, "limit": 1}
        assert deleted == ["files/requested"]
        return [], None

    async def info(*, key):
        return storage.StoredFileInfo(key=key, url="unused")

    monkeypatch.setattr(storage, "get_file_info", info)
    monkeypatch.setattr(storage, "delete_file", delete)
    monkeypatch.setattr(storage, "list_files_page", list_page)
    try:
        async with sessions.begin() as db:
            db.add(FileItem(tenant_id="default", id="requested", name="requested", type="image",
                            storage_key="files/requested", delete_requested_at=utcnow()))
        await FileCleaner(sessions).run_once()
        assert deleted == ["files/requested"]
        async with sessions() as db:
            assert (await db.get(FileItem, "requested")).deleted_at is not None
    finally:
        await engine.dispose()


@pytest.mark.asyncio
async def test_scan_never_reuses_cursor_after_new_directory_authorization(tmp_path, monkeypatch, caplog):
    """同一 Worker 换成已重新授权的前缀也不能续读原分页。"""
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'coverage.sqlite'}")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    monkeypatch.setattr(settings, "s3_endpoint_url", "https://storage.example.test")
    monkeypatch.setattr(settings, "s3_bucket_name", "test")
    seen = []

    async def page(*, prefix, cursor, limit):
        seen.append((settings.s3_base_path, prefix, cursor))
        return [], "old-page"

    monkeypatch.setattr(storage, "list_files_page", page)
    cleaner = FileCleaner(async_sessionmaker(engine))
    try:
        for base in ("old", "new"):
            monkeypatch.setattr(settings, "s3_base_path", base)
            monkeypatch.setattr(settings, "s3_orphan_cleanup_scope", orphan_cleanup_scope(engine.url))
            await cleaner.run_once()
        assert seen == [("old", "files/", None)]
        assert "cursor_scope_mismatch" in caplog.text
    finally:
        await engine.dispose()


@pytest.mark.asyncio
async def test_legacy_scope_pauses_for_incomplete_coverage(tmp_path, monkeypatch, caplog):
    """升级中未归属的文件不能被当作孤儿。"""
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'unbound.sqlite'}")
    async with engine.begin() as connection:
        # Reproduce the intermediate schema before revision 69ad3f92bc11.
        from sqlalchemy import MetaData
        legacy = MetaData()
        for table in Base.metadata.tables.values():
            table.to_metadata(legacy)
        legacy.tables["files"].c.tenant_id.nullable = True
        await connection.run_sync(legacy.create_all)
    sessions = async_sessionmaker(engine)
    monkeypatch.setattr(settings, "s3_endpoint_url", "https://storage.example.test")
    monkeypatch.setattr(settings, "s3_bucket_name", "test")
    monkeypatch.setattr(settings, "s3_orphan_cleanup_scope", orphan_cleanup_scope(engine.url))
    seen = []

    async def page(**kwargs):
        seen.append(kwargs)
        return [], None

    monkeypatch.setattr(storage, "list_files_page", page)
    try:
        async with sessions.begin() as db:
            db.add(FileItem(id="unbound", name="image", type="image", storage_key="files/unbound"))
        await FileCleaner(sessions).run_once()
        assert not seen
        assert "incomplete_coverage" in caplog.text
    finally:
        await engine.dispose()


@pytest.mark.asyncio
async def test_new_holder_between_scan_and_claim_keeps_preview(tmp_path, monkeypatch):
    """第一页处理前件时，旧版导入为仍保留的文件补入共享预览。"""
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'late.sqlite'}")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    async with sessions.begin() as db:
        for key in ('a', 'b'):
            db.add(FileItem(tenant_id='default', id=key, name=key, type='image',
                            storage_key='files/' + key, delete_requested_at=utcnow()))
    deleted = []

    async def delete(*, key):
        deleted.append(key)
        if key == 'files/a':
            async with sessions.begin() as db:
                db.add(FileItem(tenant_id='default', id='c', name='c', type='image',
                                storage_key='files/c', thumbnail_key='files/b'))

    async def info(*, key):
        return storage.StoredFileInfo(key=key, url='unused')

    async def page(**_kwargs):
        return [], None

    monkeypatch.setattr(settings, 's3_orphan_cleanup_scope', None)
    monkeypatch.setattr(storage, 'get_file_info', info)
    monkeypatch.setattr(storage, 'delete_file', delete)
    monkeypatch.setattr(storage, 'list_files_page', page)
    try:
        await FileCleaner(sessions).run_once()
        assert deleted == ['files/a']
    finally:
        await engine.dispose()
