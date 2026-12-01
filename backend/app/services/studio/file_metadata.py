"""在业务数据库会话内实现文件元数据仓储。"""

from dataclasses import asdict

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.utils import apply_keyword_filter, apply_order, paginate
from app.core.contracts.file_service import FileListQuery, FileNotFound, FilePatch, FileRecord, FileUsageRecord
from app.models.studio import FileItem, Project
from app.services.common import entity_not_found, flush_and_refresh, patch_model
from app.services.studio.file_usages import list_files_by_scope_paginated, upsert_file_usage


FILE_ORDER_FIELDS = {"name", "created_at", "updated_at"}


def _file_record(item: FileItem) -> FileRecord:
    """将持久化行投影为业务文件记录。"""
    return FileRecord(
        id=item.id, type=item.type, name=item.name, storage_key=item.storage_key,
        content_type=item.content_type, size_bytes=item.size_bytes, tags=item.tags,
        thumbnail_key=item.thumbnail_key, is_project_cover=item.is_project_cover,
        delete_requested_at=item.delete_requested_at, deleted_at=item.deleted_at,
    )


class SqlAlchemyFileMetadataRepository:
    """投影文件记录，保留现有业务事务及文件行锁。"""

    def __init__(self, db: AsyncSession):
        self._db = db

    async def get(self, file_id: str, *, for_update: bool = False) -> FileRecord | None:
        """读取文件身份和状态，可与引用检查、删除操作共享同一行锁。"""
        item = await self._db.get(FileItem, file_id, with_for_update=for_update, populate_existing=True)
        return _file_record(item) if item is not None else None

    async def list_files(self, query: FileListQuery) -> tuple[list[FileRecord], int]:
        """保留全局查询和项目用途查询各自的筛选、排序及分页规则。"""
        if query.project_id is not None:
            items, total = await list_files_by_scope_paginated(
                self._db, project_id=query.project_id, chapter_title=query.chapter_title,
                q=query.q, order=query.order, is_desc=query.is_desc, page=query.page,
                page_size=query.page_size, file_type=query.file_type,
            )
        else:
            stmt = select(FileItem).where(
                FileItem.delete_requested_at.is_(None), FileItem.deleted_at.is_(None),
                FileItem.is_project_cover.is_(False),
            )
            if query.file_type is not None:
                stmt = stmt.where(FileItem.type == query.file_type)
            stmt = apply_keyword_filter(stmt, q=query.q, fields=[FileItem.name])
            stmt = apply_order(
                stmt, model=FileItem, order=query.order, is_desc=query.is_desc,
                allow_fields=FILE_ORDER_FIELDS, default="created_at",
            )
            items, total = await paginate(
                self._db, stmt=stmt.order_by(FileItem.id), page=query.page, page_size=query.page_size,
            )
        return [_file_record(item) for item in items], total

    async def get_with_usages(self, file_id: str) -> tuple[FileRecord, list[FileUsageRecord]] | None:
        """使用同一会话读取文件详情及用途，避免懒加载逃离事务。"""
        item = await self._db.get(FileItem, file_id, options=(selectinload(FileItem.usages),), populate_existing=True)
        if item is None:
            return None
        return _file_record(item), [
            FileUsageRecord(
                id=usage.id, file_id=usage.file_id, project_id=usage.project_id,
                chapter_id=usage.chapter_id, usage_kind=usage.usage_kind, source_ref=usage.source_ref,
            )
            for usage in item.usages
        ]

    async def update(self, file_id: str, changes: FilePatch) -> FileRecord:
        """将调用方事务中持有的行锁下的业务更新写入文件记录。"""
        item = await self._db.get(FileItem, file_id)
        if item is None:
            raise FileNotFound(entity_not_found("File"))
        patch_model(item, dict(changes))
        return _file_record(await flush_and_refresh(self._db, item))

    async def add(self, record: FileRecord) -> None:
        """在现有事务中登记记录，使随后写入的文件用途能取得该记录。"""
        self._db.add(FileItem(**asdict(record)))
        await self._db.flush()

    async def project_exists(self, project_id: str) -> bool:
        """检查上传关联的项目是否存在。"""
        return await self._db.get(Project, project_id) is not None

    async def record_usage(
        self, file_id: str, *, project_id: str, chapter_id: str | None, usage_kind: str,
        source_ref: str | None,
    ) -> None:
        """由现有用途服务在同一会话中维护文件引用。"""
        await upsert_file_usage(
            self._db, file_id=file_id, project_id=project_id, chapter_id=chapter_id,
            usage_kind=usage_kind, source_ref=source_ref,
        )
