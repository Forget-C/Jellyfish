"""文件服务：封装文件上传、下载、列表、详情、更新与删除。"""

from __future__ import annotations

import asyncio
import logging
import os
import re
import uuid
from collections.abc import Callable
from contextlib import AbstractAsyncContextManager
from datetime import UTC, datetime, timedelta
from pathlib import Path
from tempfile import SpooledTemporaryFile
from typing import Any

from fastapi import HTTPException, UploadFile
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.utils import apply_keyword_filter, apply_order, paginate
from app.core import storage
from app.core.contracts.file_service import (
    FileByteRange, FileConflict, FileDeleted, FileDownload, FileMetadataRepository, FileNotFound,
    FileRecord, FileService, FileUpload, FileUploadError, GeneratedOutputSource, InvalidFileRange,
    InvalidGeneratedOutput,
)
from app.core.contracts.storage import StorageBackend, StoredFileMissing
from app.models.studio import FileItem, FileType
from app.schemas.common import ApiResponse, PaginatedData, paginated_response
from app.schemas.studio import FileDetailRead, FileRead, FileUpdate, FileUsageRead, FileUsageWrite
from app.services.common import get_or_404, entity_not_found, flush_and_refresh, patch_model
from app.services.directing.media import probe_duration
from app.services.studio.file_metadata import SqlAlchemyFileMetadataRepository
from app.services.studio.file_usages import upsert_file_usage
from app.services.task_service import utcnow

FILE_ORDER_FIELDS = {"name", "created_at", "updated_at"}
logger = logging.getLogger(__name__)


def _detect_file_type(filename: str) -> FileType:
    _, ext = os.path.splitext(filename.lower())
    if ext in {".jpg", ".jpeg", ".png", ".webp", ".gif"}:
        return FileType.image
    if ext in {".mp4", ".mov", ".mkv", ".avi", ".webm"}:
        return FileType.video
    if ext in {".mp3", ".wav", ".ogg", ".m4a", ".aac", ".flac", ".opus"}:
        return FileType.audio
    raise FileUploadError(f"不支持的文件类型: {ext or '未知后缀'}")


def _build_display_name(filename: str, name: str | None) -> str:
    if name:
        return name
    base, _ = os.path.splitext(filename)
    return base or filename


def _resolve_download_media_type(filename: str) -> str:
    ext = Path(filename).suffix.lower()
    media_types = {
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".png": "image/png",
        ".webp": "image/webp",
        ".gif": "image/gif",
        ".mp4": "video/mp4",
        ".mov": "video/quicktime",
        ".mp3": "audio/mpeg",
        ".wav": "audio/wav",
        ".ogg": "audio/ogg",
        ".m4a": "audio/mp4",
        ".aac": "audio/aac",
        ".flac": "audio/flac",
        ".opus": "audio/ogg",
    }
    if ext in media_types:
        return media_types[ext]
    if ext in {".mkv", ".avi", ".webm"}:
        return f"video/{ext.lstrip('.')}"
    return "application/octet-stream"


async def list_files_paginated(
    db: AsyncSession,
    *,
    q: str | None,
    order: str | None,
    is_desc: bool,
    page: int,
    page_size: int,
    file_type: FileType | None = None,
) -> ApiResponse[PaginatedData[FileRead]]:
    """分页查询文件。"""
    stmt = select(FileItem).where(
        FileItem.delete_requested_at.is_(None), FileItem.deleted_at.is_(None), FileItem.is_project_cover.is_(False),
    )
    if file_type is not None:
        stmt = stmt.where(FileItem.type == file_type)
    stmt = apply_keyword_filter(stmt, q=q, fields=[FileItem.name])
    stmt = apply_order(
        stmt,
        model=FileItem,
        order=order,
        is_desc=is_desc,
        allow_fields=FILE_ORDER_FIELDS,
        default="created_at",
    )
    items, total = await paginate(db, stmt=stmt.order_by(FileItem.id), page=page, page_size=page_size)
    return paginated_response(
        [FileRead.model_validate(x) for x in items],
        page=page,
        page_size=page_size,
        total=total,
    )


async def get_file_detail(
    db: AsyncSession,
    *,
    file_id: str,
) -> FileDetailRead:
    """获取文件详情。"""
    stmt = select(FileItem).options(selectinload(FileItem.usages)).where(FileItem.id == file_id)
    res = await db.execute(stmt)
    obj = res.scalars().first()
    if obj is None or obj.is_project_cover:
        raise HTTPException(status_code=404, detail=entity_not_found("File"))
    usages = [FileUsageRead.model_validate(u) for u in (obj.usages or [])]
    base = FileRead.model_validate(obj)
    return FileDetailRead(**base.model_dump(), usages=usages)


async def update_file_meta(
    db: AsyncSession,
    *,
    file_id: str,
    body: FileUpdate,
) -> FileItem:
    """更新文件元信息，并按需写入 usage。"""
    obj = await require_available_file(db, file_id=file_id)
    data = body.model_dump(exclude_unset=True)
    usage_payload = data.pop("usage", None)
    patch_model(obj, data)
    if usage_payload is not None:
        u = FileUsageWrite.model_validate(usage_payload)
        await upsert_file_usage(
            db,
            file_id=file_id,
            project_id=u.project_id,
            chapter_id=u.chapter_id,

            usage_kind=u.usage_kind,
            source_ref=u.source_ref,
        )
    return await flush_and_refresh(db, obj)


class StudioFileService:
    """协调业务文件登记、用途关联与对象存储。"""

    def __init__(
        self, metadata: FileMetadataRepository, file_storage: StorageBackend,
        transaction: Callable[[], AbstractAsyncContextManager[object]],
    ):
        self._metadata = metadata
        self._storage = file_storage
        self._transaction = transaction

    async def store_generated_output(
        self, task_id: str, ordinal: int, kind: str,
        open_source: Callable[[], AbstractAsyncContextManager[GeneratedOutputSource]],
    ) -> None:
        """收取产物的存储 I/O 与登记分为独立阶段，重试优先复用已有对象。"""
        async with self._transaction():
            registered, measure_duration = await self._metadata.generated_output_state(task_id, ordinal)
        if registered:
            return

        file_id = uuid.uuid5(uuid.NAMESPACE_URL, f"jellyfish:{task_id}:{ordinal}").hex
        key = f"generated/{task_id}/{ordinal}"
        file_type = FileType.image if kind == "image_generation" else FileType.video
        duration_ms = None
        try:
            info = await self._storage.get_file_info(key=key)
        except StoredFileMissing:
            info = None
        if info is not None:
            if not info.size or not info.content_type:
                raise InvalidGeneratedOutput("stored_output_incomplete")
            size, content_type, content_hash = info.size, info.content_type, info.sha256
            if not content_type.startswith(f"{file_type.value}/"):
                raise InvalidGeneratedOutput("stored_output_type_mismatch")
            if measure_duration:
                with SpooledTemporaryFile(max_size=8 * 1024 * 1024) as measured:
                    measured.write(await self._storage.download_file(key=key))
                    duration_ms = await asyncio.to_thread(probe_duration, measured)
        else:
            async with open_source() as source:
                size, content_type, content_hash = source.size, source.content_type, source.sha256
                if not size:
                    raise InvalidGeneratedOutput("provider_output_empty")
                if not content_type.startswith(f"{file_type.value}/"):
                    raise InvalidGeneratedOutput("provider_output_type_mismatch")
                if measure_duration:
                    duration_ms = await asyncio.to_thread(probe_duration, source.data)
                await self._storage.upload_file(
                    key=key, data=source.data, content_type=content_type, sha256=content_hash,
                )

        async with self._transaction():
            if await self._metadata.get(file_id) is None:
                await self._metadata.add(FileRecord(
                    id=file_id, type=file_type, name=f"{task_id}-{ordinal}", storage_key=key,
                    content_type=content_type, size_bytes=size, content_hash=content_hash,
                    duration_ms=duration_ms,
                ))
            await self._metadata.register_generated_output(task_id, ordinal, file_id)

    async def upload_file(self, request: FileUpload) -> FileRecord:
        """在字节完整保存后登记文件，沿用调用方的数据库事务。"""
        filename = request.filename
        if not filename:
            raise FileUploadError("上传文件缺少文件名")
        if request.project_id and not await self._metadata.project_exists(request.project_id):
            raise FileNotFound("Project not found")
        file_type = _detect_file_type(filename)
        file_id = request.file_id or uuid.uuid4().hex
        key = f"files/{file_id}{Path(filename).suffix.lower()}"
        await self._storage.upload_file(key=key, data=request.data, content_type=request.content_type)

        record = FileRecord(
            id=file_id, type=file_type, name=_build_display_name(filename, request.name),
            storage_key=key, content_type=request.content_type or _resolve_download_media_type(filename),
            size_bytes=request.size,
        )
        await self._metadata.add(record)
        if request.project_id and request.usage_kind:
            await self._metadata.record_usage(
                file_id, project_id=request.project_id, chapter_id=request.chapter_id,
                usage_kind=request.usage_kind, source_ref=request.source_ref,
            )
        return record

    async def request_delete(self, file_id: str) -> None:
        """在文件行锁下核对引用，并由 Worker 在事务提交后清理字节。"""
        record = await self._metadata.get(file_id, for_update=True)
        if record is None or record.delete_requested_at is not None:
            return
        if record.is_project_cover:
            raise FileConflict("请在项目设置中管理封面")
        await self._metadata.require_unreferenced(record)
        await self._metadata.mark_delete_requested(record.id, utcnow())

    async def release_upload_retention(self, file_id: str, project_id: str) -> None:
        """释放指定项目的上传保留，其他使用者继续受保护。"""
        record = await self._metadata.get(file_id, for_update=True)
        if record is None:
            raise FileNotFound(entity_not_found("File"))
        if record.delete_requested_at is not None or record.deleted_at is not None:
            raise FileDeleted("File deleted")
        if record.is_project_cover:
            raise FileNotFound(entity_not_found("File"))
        ids = await self._metadata.upload_retention_ids(record.id, project_id)
        if not ids:
            raise FileNotFound("Upload retention not found")
        await self._metadata.require_unreferenced(record, ignored_usage_ids=ids)
        await self._metadata.remove_upload_retention(ids)

    async def cleanup_once(self, *, after_id: str, limit: int) -> str:
        """关闭读取事务后删除字节，逐项记账，失败时下一轮重试。"""
        async with self._transaction():
            pending = await self._metadata.list_pending_deletions(after_id=after_id, limit=limit)
        for item in pending:
            try:
                for key in dict.fromkeys(value for value in (item.storage_key, item.thumbnail_key) if value):
                    await self._storage.delete_file(key=key)
                async with self._transaction():
                    await self._metadata.mark_deleted(item.id, utcnow())
            except Exception as error:
                logger.warning("file cleanup failed: file=%s error=%s", item.id, type(error).__name__)
        return pending[-1].id if len(pending) == limit else ""

    async def cleanup_orphans_once(
        self, *, prefix: str, cursor: str | None, limit: int, on_deleted: Callable[[str], None],
    ) -> str | None:
        """在已授权范围内清理一页超过宽限期的孤儿对象。"""
        objects, next_cursor = await self._storage.list_files_page(prefix=prefix, cursor=cursor, limit=limit)
        cutoff = datetime.now(UTC) - timedelta(days=1)
        for item in objects:
            modified = item.last_modified
            if not isinstance(modified, datetime) or modified.tzinfo is None or modified > cutoff:
                continue
            async with self._transaction():
                protected = await self._metadata.has_registered_key(item.key)
                if not protected and item.key.startswith("generated/"):
                    protected = await self._metadata.has_active_task(item.key.split("/", 2)[1])
            if protected:
                continue
            try:
                await self._storage.delete_file(key=item.key)
            except Exception as error:
                logger.warning("orphan cleanup failed: error=%s", type(error).__name__)
            else:
                on_deleted(item.key)
        return next_cursor

    async def download_file(self, file_id: str, byte_range: str | None = None) -> FileDownload:
        """读取业务文件并处理浏览器所请求的单段区间。"""
        record = await self._metadata.get(file_id)
        if record is None:
            raise FileNotFound(entity_not_found("File"))
        if record.delete_requested_at is not None or record.deleted_at is not None:
            raise FileDeleted("File deleted")
        try:
            content = await self._storage.download_file(key=record.storage_key)
        except StoredFileMissing as error:
            raise FileNotFound("File content not found") from error
        filename = Path(record.storage_key).name or "download"
        media_type = record.content_type
        if media_type == "application/octet-stream":
            media_type = _resolve_download_media_type(filename)
        if not byte_range:
            return FileDownload(content, filename, media_type)

        total = len(content)
        match = re.fullmatch(r"bytes=(\d*)-(\d*)", byte_range.strip())
        if match is None or not any(match.groups()) or not total:
            raise InvalidFileRange("Invalid byte range", total)
        left, right = match.groups()
        start = int(left) if left else max(0, total - int(right))
        end = min(total - 1, int(right)) if left and right else total - 1
        if start >= total or end < start:
            raise InvalidFileRange("Byte range outside file", total)
        return FileDownload(content[start:end + 1], filename, media_type, FileByteRange(start, end, total))


def build_file_service(db: AsyncSession) -> FileService:
    """把文件服务绑定到调用方已有的数据库事务和存储后端。"""
    return StudioFileService(SqlAlchemyFileMetadataRepository(db), storage.storage_backend, db.begin)


async def upload_file(
    db: AsyncSession,
    *,
    file: UploadFile,
    name: str | None = None,
    project_id: str | None = None,
    chapter_id: str | None = None,
    usage_kind: str | None = None,
    source_ref: str | None = None,
    file_id: str | None = None,
) -> FileItem:
    """沿用派生素材调用的 ORM 返回值，共用文件服务的上传流程。"""
    try:
        record = await build_file_service(db).upload_file(FileUpload(
            filename=file.filename, data=file.file, content_type=file.content_type, size=file.size,
            name=name, project_id=project_id, chapter_id=chapter_id, usage_kind=usage_kind,
            source_ref=source_ref, file_id=file_id,
        ))
    except FileUploadError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error
    except FileNotFound as error:
        raise HTTPException(status_code=404, detail=str(error)) from error
    return await get_or_404(db, FileItem, record.id, detail=entity_not_found("File"))


async def get_storage_info(
    db: AsyncSession,
    *,
    file_id: str,
) -> dict[str, Any]:
    """读取对象存储信息。"""
    file_item = await require_available_file(db, file_id=file_id, lock=False)
    info = await storage.get_file_info(key=file_item.storage_key)
    return {
        "key": info.key,
        "url": info.url,
        "size": info.size,
        "content_type": info.content_type,
        "etag": info.etag,
    }


async def delete_file(
    db: AsyncSession,
    *,
    file_id: str,
) -> None:
    """保留原业务调用的 HTTP 错误语义，共用文件服务的删除申请。"""
    try:
        await build_file_service(db).request_delete(file_id)
    except FileConflict as error:
        raise HTTPException(status_code=409, detail=str(error)) from error


async def require_available_file(
    db: AsyncSession, *, file_id: str, lock: bool = True, expected_type: str | None = None,
    allow_project_cover: bool = False,
) -> FileItem:
    """新增使用关系前锁定文件，与删除登记串行化，拒绝再次使用已删除内容。"""
    file = await db.get(FileItem, file_id, with_for_update=lock, populate_existing=True)
    if file is None:
        raise HTTPException(status_code=404, detail=entity_not_found("File"))
    if file.delete_requested_at is not None or file.deleted_at is not None:
        raise HTTPException(status_code=410, detail="File deleted")
    if file.is_project_cover and not allow_project_cover:
        raise HTTPException(status_code=404, detail=entity_not_found("File"))
    if expected_type is not None and file.type != expected_type:
        raise HTTPException(status_code=422, detail=f"Expected {expected_type} file")
    return file
