"""删除文件字节并清理遗留上传，保留任务历史与文件元信息。"""

import argparse
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from hashlib import sha256
from functools import partial
import json
import logging
from pathlib import Path
from urllib.parse import urlsplit

from sqlalchemy import LargeBinary, cast, func, or_, select
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncSession
from sqlalchemy.engine import URL, make_url

from app.config import settings
from app.core.tenant_access import TenantSession
from app.models.studio import FileItem
from app.models.task import Task
from app.services.studio.files import build_file_service

ORPHAN_AUDIT_LOGGER = "app.services.file_cleanup.audit"
_SCAN_DIRECTORIES = ("files/", "generated/")
_audit = logging.getLogger(ORPHAN_AUDIT_LOGGER)


def _legacy_scope(database: URL) -> str | None:
    """Identify the database and storage namespace without using database credentials."""
    endpoint = (settings.s3_endpoint_url or "").strip().rstrip("/")
    # Driver options can override the database target, and boto can discover another endpoint.
    if not endpoint or not settings.s3_bucket_name or database.query or not database.database or database.database == ":memory:":
        return None
    location = str(Path(database.database).resolve()) if database.get_backend_name() == "sqlite" else database.database
    scope = (
        database.get_backend_name(), database.host, database.port, location,
        endpoint, settings.s3_region_name, settings.s3_addressing_style,
        settings.s3_bucket_name, settings.s3_base_path.strip().strip("/"),
    )
    return sha256(json.dumps(scope).encode()).hexdigest()


def orphan_cleanup_scope(database: URL, *, tenant_id: str = "default") -> str | None:
    """为一个租户生成部署许可。保留旧库、桶和前缀指纹，并固定扫描目录。"""
    namespace = _legacy_scope(database)
    if not namespace or not tenant_id or len(tenant_id) > 64 or any(c.isspace() for c in tenant_id):
        return None
    binding = json.dumps((namespace, tenant_id, _SCAN_DIRECTORIES)).encode()
    return f"{tenant_id}:{sha256(binding).hexdigest()}"


def _authorized_tenant(database: URL, authorization: str) -> str | None:
    """原指纹只覆盖默认租户两个既有目录，不扩展到新目录或其他租户。"""
    if _SCAN_DIRECTORIES == ("files/", "generated/") and authorization == _legacy_scope(database):
        return "default"
    tenant_id, _, _ = authorization.rpartition(":")
    return tenant_id if authorization == orphan_cleanup_scope(database, tenant_id=tenant_id) else None


@asynccontextmanager
async def _lock_objects(connection: AsyncConnection, tenant_id: str, keys: tuple[str, ...]):
    """MySQL 连接锁跨短事务保持，进程退出后自动释放。SQLite 仅用于单进程测试。"""
    if connection.dialect.name == "sqlite":
        yield True
        return
    names = [sha256(json.dumps(("file-cleanup", tenant_id, key)).encode()).hexdigest() for key in keys]
    acquired = []
    try:
        async with connection.begin():
            for name in names:
                if await connection.scalar(select(func.get_lock(name, 0))) != 1:
                    break
                acquired.append(name)
        yield len(acquired) == len(names)
    finally:
        # 仅释放本轮取得的锁。释放失败时丢弃连接，防止锁随连接回池。
        try:
            async with connection.begin():
                for name in acquired:
                    if await connection.scalar(select(func.release_lock(name))) != 1:
                        raise RuntimeError("file cleanup lock lost")
        except BaseException:
            await connection.invalidate()
            raise


class FileCleaner:
    """每轮只处理一批删除和一页孤儿对象；游标仅用于公平扫描，不承担恢复执行。"""

    def __init__(self, sessions, *, batch_size: int = 100, worker_id: str | None = None):
        """注入会话工厂，租户发现和逐件领取使用独立事务。"""
        self.sessions = sessions
        self.worker_id = worker_id
        self.batch_size = batch_size
        self.delete_cursors: dict[str, str] = {}
        self.prefix = _SCAN_DIRECTORIES[0]
        self.object_cursor: tuple[str, str, str] | None = None

    async def run_once(self) -> None:
        """失败删除保留标记供后续轮次重试，不阻塞其他文件。"""
        # 跨租户只发现已批准删除的范围，字节清理和记账均在原租户内进行。
        async with self.sessions() as db:
            engine = db.bind
            pending = select(FileItem.tenant_id, cast(FileItem.tenant_id, LargeBinary).label("exact_tenant")).where(
                FileItem.delete_requested_at.is_not(None), FileItem.deleted_at.is_(None),
                FileItem.tenant_id.is_not(None),
            ).distinct()
            tenants = list(await db.scalars(pending))
        for tenant_id in tenants:
            async with engine.connect() as connection, AsyncSession(
                connection, sync_session_class=TenantSession, tenant_id=tenant_id,
            ) as db:
                cursor = await build_file_service(db).cleanup_once(
                    after_id=self.delete_cursors.get(tenant_id, ""), limit=self.batch_size,
                    lock_objects=partial(_lock_objects, connection, tenant_id),
                )
                if cursor:
                    self.delete_cursors[tenant_id] = cursor
                else:
                    self.delete_cursors.pop(tenant_id, None)

        if settings.s3_orphan_cleanup_scope:
            await self._scan(engine, settings.s3_orphan_cleanup_scope)

    async def _scan(self, engine, authorization: str) -> None:
        """旧许可仅覆盖默认租户原有两个目录。限定维护会话不继承用户可见集合。"""
        if (engine is not getattr(self.sessions, "kw", {}).get("bind")
                or getattr(engine, "url", None) is None
                or self.prefix not in _SCAN_DIRECTORIES):
            _audit.warning("orphan_scan_paused unverified_scope")
            return
        tenant_id = _authorized_tenant(engine.url, authorization)
        if not tenant_id:
            _audit.warning("orphan_scan_paused unverified_scope")
            return
        if self.object_cursor and self.object_cursor[:2] != (authorization, self.prefix):
            _audit.warning("orphan_scan_paused cursor_scope_mismatch")
            return
        # 过渡迁移期间，无法归属的旧行在租户会话不可见，先在全库仅检查是否存在。
        async with AsyncSession(engine) as check:
            for model in (FileItem, Task):
                missing = or_(model.tenant_id.is_(None), func.trim(model.tenant_id) == "")
                if await check.scalar(select(select(model.id).where(missing).exists())):
                    _audit.warning("orphan_scan_paused incomplete_coverage")
                    return
        async with AsyncSession(engine, sync_session_class=TenantSession, tenant_id=tenant_id) as db:
            token = await build_file_service(db).cleanup_orphans_once(
                prefix=self.prefix, cursor=self.object_cursor[2] if self.object_cursor else None,
                limit=self.batch_size, on_deleted=lambda key: self._audit_orphan_deletion(tenant_id, key),
            )
        self.object_cursor = (authorization, self.prefix, token) if token else None
        if self.object_cursor is None:
            self.prefix = "generated/" if self.prefix == "files/" else "files/"

    def _audit_orphan_deletion(self, tenant_id: str, key: str) -> None:
        """记录授权命名空间及已清理的逻辑 key。"""
        endpoint = urlsplit(settings.s3_endpoint_url or "")
        logging.getLogger(ORPHAN_AUDIT_LOGGER).info("orphan_object_deleted %s", json.dumps({
            "at": datetime.now(UTC).isoformat(),
            "worker_id": self.worker_id,
            "tenant_id": tenant_id,
            "endpoint_host": endpoint.hostname,
            "endpoint_port": endpoint.port or (443 if endpoint.scheme == "https" else 80),
            "bucket": settings.s3_bucket_name,
            "prefix": settings.s3_base_path.strip().strip("/"),
            "object_key": key,
            "reason": "unregistered_object_past_grace_period",
        }, ensure_ascii=False))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="生成一个租户的孤儿对象扫描许可")
    parser.add_argument("--tenant", default="default")
    configured = orphan_cleanup_scope(make_url(settings.database_url), tenant_id=parser.parse_args().tenant)
    if configured is None:
        raise SystemExit("A valid tenant, a persistent database without URL options, an explicit S3 endpoint and a bucket are required")
    print(configured)
