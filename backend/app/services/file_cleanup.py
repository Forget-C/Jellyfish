"""删除文件字节并清理遗留上传，保留任务历史与文件元信息。"""

from datetime import UTC, datetime
from hashlib import sha256
import json
import logging
from pathlib import Path
from urllib.parse import urlsplit

from sqlalchemy import LargeBinary, cast, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.engine import URL, make_url

from app.config import settings
from app.core.tenant_access import TenantSession
from app.models.studio import FileItem
from app.services.studio.files import build_file_service

ORPHAN_AUDIT_LOGGER = "app.services.file_cleanup.audit"


def orphan_cleanup_scope(database: URL) -> str | None:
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


class FileCleaner:
    """每轮只处理一批删除和一页孤儿对象；游标仅用于公平扫描，不承担恢复执行。"""

    def __init__(self, sessions, *, batch_size: int = 100, worker_id: str | None = None):
        """注入会话工厂，存储调用前关闭读事务。"""
        self.sessions = sessions
        self.worker_id = worker_id
        self.batch_size = batch_size
        self.delete_cursors: dict[str, str] = {}
        self.prefix = "files/"
        self.object_cursor = None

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
            async with AsyncSession(engine, sync_session_class=TenantSession, tenant_id=tenant_id) as db:
                cursor = await build_file_service(db).cleanup_once(
                    after_id=self.delete_cursors.get(tenant_id, ""), limit=self.batch_size,
                )
                if cursor:
                    self.delete_cursors[tenant_id] = cursor
                else:
                    self.delete_cursors.pop(tenant_id, None)

        async with self.sessions() as db:
            files = build_file_service(db)
            configured_scope = settings.s3_orphan_cleanup_scope
            bind = getattr(self.sessions, "kw", {}).get("bind")
            database = getattr(bind, "url", None)
            if configured_scope and database is not None and configured_scope == orphan_cleanup_scope(database):
                self.object_cursor = await files.cleanup_orphans_once(
                    prefix=self.prefix, cursor=self.object_cursor, limit=self.batch_size,
                    on_deleted=self._audit_orphan_deletion,
                )
                if self.object_cursor is None:
                    self.prefix = "generated/" if self.prefix == "files/" else "files/"

    def _audit_orphan_deletion(self, key: str) -> None:
        """记录授权命名空间及已清理的逻辑 key。"""
        endpoint = urlsplit(settings.s3_endpoint_url or "")
        logging.getLogger(ORPHAN_AUDIT_LOGGER).info("orphan_object_deleted %s", json.dumps({
            "at": datetime.now(UTC).isoformat(),
            "worker_id": self.worker_id,
            "endpoint_host": endpoint.hostname,
            "endpoint_port": endpoint.port or (443 if endpoint.scheme == "https" else 80),
            "bucket": settings.s3_bucket_name,
            "prefix": settings.s3_base_path.strip().strip("/"),
            "object_key": key,
            "reason": "unregistered_object_past_grace_period",
        }, ensure_ascii=False))


if __name__ == "__main__":
    configured = orphan_cleanup_scope(make_url(settings.database_url))
    if configured is None:
        raise SystemExit("A persistent database without URL options, an explicit S3 endpoint and a bucket are required")
    print(configured)
