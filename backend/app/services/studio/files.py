"""文件服务：封装文件上传、下载、列表、详情、更新与删除。"""

from __future__ import annotations

import asyncio
import hashlib
import logging
import os
import re
import uuid
from collections.abc import Awaitable, Callable
from contextlib import AbstractAsyncContextManager
from datetime import UTC, datetime, timedelta
from pathlib import Path
from tempfile import SpooledTemporaryFile

from fastapi import HTTPException, UploadFile
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import storage
from app.core.contracts.file_service import (
    FileByteRange, FileConflict, FileDeleted, FileDownload, FileListQuery, FileMetadataRepository,
    FileNotFound, FilePatch, FileRecord, FileService, FileStorageInfo, FileUpload, FileUploadError,
    FileUsageRecord, FileUsageUpdate, FileView, GeneratedOutputSource, InvalidFileRange, InvalidGeneratedOutput,
)
from app.core.contracts.generation import APPEARANCE_IMAGE_TARGETS
from app.core.contracts.storage import StorageBackend, StorageFailure, StoredFileMissing
from app.core.tenant_access import TenantAsyncSession, TenantSession
from app.core.tenant_storage import TenantStorageBackend
from app.models.studio import FileItem, FileType
from app.services.common import get_or_404, entity_not_found
from app.services.directing import media as directing_media
from app.services.studio.file_access import file_condition
from app.services.studio.file_metadata import SqlAlchemyFileMetadataRepository
from app.services.task_service import utcnow


logger = logging.getLogger(__name__)


async def read_generated_image(storage_backend: StorageBackend, key: str, size: int | None, digest: str | None) -> bytes:
    """按登记依据校验生成图片原件。存储访问故障须与已确认损坏分开处理。"""
    from app.services.studio.image_upload import MAX_IMAGE_BYTES, image_format

    data = await storage_backend.download_file(key=key, max_bytes=MAX_IMAGE_BYTES + 1)
    if not data or len(data) > MAX_IMAGE_BYTES or size != len(data) or (
            digest and hashlib.sha256(data).hexdigest() != digest):
        raise InvalidGeneratedOutput("stored_output_incomplete")
    try:
        await asyncio.to_thread(image_format, data)
    except HTTPException as exc:
        if exc.status_code != 422:
            raise
        raise InvalidGeneratedOutput(str(exc.detail)) from exc
    return data


def detect_file_type(filename: str) -> FileType:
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


def resolve_download_media_type(filename: str) -> str:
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


def thumbnail_url(file_id: str) -> str:
    """目录与画布仅发布业务地址，读取时重新核实源文件权限。"""
    return f"/api/v1/studio/files/{file_id}/thumbnail"


class StudioFileService:
    """协调业务文件记录、用途关联与对象存储。"""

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
        *, authorize: Callable[[], Awaitable[None]], verify_image: bool = False,
    ) -> None:
        """收取产物的存储 I/O 与登记分为独立阶段，重试优先复用已有对象。"""
        async with self._transaction():
            registered, target_type = await self._metadata.generated_output_state(task_id, ordinal)
        if registered:
            return

        measure_duration = target_type == "directing_unit"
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
                    duration_ms = await asyncio.to_thread(directing_media.probe_duration, measured)
        else:
            async with open_source() as source:
                size, content_type, content_hash = source.size, source.content_type, source.sha256
                if not size:
                    raise InvalidGeneratedOutput("provider_output_empty")
                if not content_type.startswith(f"{file_type.value}/"):
                    raise InvalidGeneratedOutput("provider_output_type_mismatch")
                if measure_duration:
                    duration_ms = await asyncio.to_thread(directing_media.probe_duration, source.data)
                await authorize()
                await self._storage.upload_file(
                    key=key, data=source.data, content_type=content_type, sha256=content_hash,
                )

        if target_type in APPEARANCE_IMAGE_TARGETS or verify_image:
            await authorize()
            await read_generated_image(self._storage, key, size, content_hash)

        # 上传或复用存储对象都可能跨越取消、接管或撤权。未登记字节由原租户清理。
        await authorize()
        async with self._transaction():
            if await self._metadata.get(file_id) is None:
                await self._metadata.add(FileRecord(
                    id=file_id, type=file_type, name=f"generated-{file_id[:12]}", storage_key=key,
                    content_type=content_type, size_bytes=size, content_hash=content_hash,
                    duration_ms=duration_ms,
                ))
            await self._metadata.register_generated_output(task_id, ordinal, file_id)

    async def upload_file(self, request: FileUpload) -> FileView:
        """在字节完整保存后登记文件，沿用调用方的数据库事务。"""
        filename = request.filename
        if not filename:
            raise FileUploadError("上传文件缺少文件名")
        if request.project_id and not await self._metadata.project_exists(request.project_id):
            raise FileNotFound("Project not found")
        file_type = detect_file_type(filename)
        file_id = request.file_id or uuid.uuid4().hex
        key = f"files/{file_id}{Path(filename).suffix.lower()}"
        await self._storage.upload_file(key=key, data=request.data, content_type=request.content_type)

        record = FileRecord(
            id=file_id, type=file_type, name=_build_display_name(filename, request.name),
            storage_key=key, content_type=request.content_type or resolve_download_media_type(filename),
            size_bytes=request.size,
        )
        await self._metadata.add(record, upload=request)
        return self._file_view(record)

    def _file_view(self, record: FileRecord) -> FileView:
        """投影缩略图地址，已删除文件仍可查看业务元数据。"""
        deleted = record.deleted_at is not None or record.delete_requested_at is not None
        thumbnail = ""
        if not deleted:
            if record.thumbnail_key:
                thumbnail = thumbnail_url(record.id)
            elif record.type == FileType.image:
                thumbnail = f"/api/v1/studio/files/{record.id}/download"
        return FileView(
            record.id, record.type, record.name, thumbnail, record.tags, deleted, record.width, record.height,
            delete_storage_failed=record.delete_storage_failed,
            deletion_status="deleted" if record.deleted_at else "pending" if deleted else None,
        )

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
        record = await self._require_record(file_id, for_update=True)
        ids = await self._metadata.upload_retention_ids(record.id, project_id)
        if not ids:
            raise FileNotFound("Upload retention not found")
        await self._metadata.require_unreferenced(record, project_id=project_id, ignored_usage_ids=ids)
        await self._metadata.remove_upload_retention(ids)

    async def _delete_objects(self, item, keys, sizes) -> bool:
        """先按键记录实测长度。已缺失且无前次证据时保持未知，单侧失败不阻塞另一侧。"""
        # 共享对象由最后一件清理，其他件未减少对象长度。
        sizes.update({key: 0 for key in item.keys if key not in keys})
        present = {}
        for key in keys:
            try:
                info = await self._storage.get_file_info(key=key)
            except StoredFileMissing:
                sizes.setdefault(key, None)
                present[key] = False
            except StorageFailure:
                continue
            else:
                sizes[key] = info.size if info.size is not None and info.size >= 0 else None
                present[key] = True
        async with self._transaction():
            await self._metadata.record_deletion_sizes(item.id, sizes)
        complete = len(present) == len(keys)
        for key, exists in present.items():
            try:
                if exists:
                    await self._storage.delete_file(key=key)
                # HEAD 404 也可能表示整个桶不可用，必须在原租户范围内复核。
                items, cursor = await self._storage.list_files_page(prefix=key, limit=1)
                while cursor and not any(obj.key == key for obj in items):
                    items, cursor = await self._storage.list_files_page(prefix=key, cursor=cursor, limit=1000)
                if any(obj.key == key for obj in items):
                    complete = False
            except StorageFailure:
                complete = False
        return complete

    async def cleanup_once(
        self, *, after_id: str, limit: int,
        lock_objects: Callable[[tuple[str, ...]], AbstractAsyncContextManager[bool]],
    ) -> str:
        """持有对象锁至记账结束。存储操作在事务外，中断后由下一轮接续。"""
        async with self._transaction():
            pending = await self._metadata.list_pending_deletions(after_id=after_id, limit=limit)
        for item in pending:
            try:
                async with lock_objects(item.keys) as acquired:
                    if not acquired:
                        continue
                    async with self._transaction():
                        claim = await self._metadata.deletion_keys(item)
                    if claim is None:
                        continue
                    complete = await self._delete_objects(item, *claim)
                    async with self._transaction():
                        if complete:
                            await self._metadata.mark_deleted(item.id, utcnow())
                        else:
                            logger.warning("file cleanup storage failure: file=%s", item.id)
                            await self._metadata.mark_delete_storage_failed(item.id)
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

    async def download_file(
        self, file_id: str, byte_range: str | None = None, *, thumbnail: bool = False,
    ) -> FileDownload:
        """读取业务文件并处理浏览器所请求的单段区间。"""
        record = await self._require_record(file_id, allow_project_cover=True)
        key = record.thumbnail_key if thumbnail else record.storage_key
        if not key:
            raise FileNotFound("File content not found")
        try:
            content = await self._storage.download_file(key=key)
        except StoredFileMissing as error:
            raise FileNotFound("File content not found") from error
        filename = Path(key).name or "download"
        media_type = resolve_download_media_type(filename) if thumbnail else record.content_type
        if thumbnail:
            filename = f"{record.id}{Path(key).suffix}"
        if media_type == "application/octet-stream":
            media_type = resolve_download_media_type(filename)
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

    async def list_files(self, query: FileListQuery) -> tuple[list[FileView], int]:
        """将目录查询结果投影为可展示的文件。"""
        records, total = await self._metadata.list_files(query)
        return [self._file_view(record) for record in records], total

    async def get_file(self, file_id: str) -> tuple[FileView, list[FileUsageRecord]]:
        """读取文件详情和用途，包含已删除文件。"""
        result = await self._metadata.get_with_usages(file_id)
        if result is None or result[0].is_project_cover:
            raise FileNotFound(entity_not_found("File"))
        record, usages = result
        return self._file_view(record), usages

    async def update_file(
        self, file_id: str, changes: FilePatch, *, usage: FileUsageUpdate | None = None,
    ) -> FileView:
        """在文件锁下协调字段更新及可选用途的写入。"""
        record = await self._require_record(file_id, for_update=True)
        if changes:
            record = await self._metadata.update(file_id, changes)
        if usage is not None:
            await self._metadata.record_usage(
                file_id, project_id=usage.project_id, chapter_id=usage.chapter_id,
                usage_kind=usage.usage_kind, source_ref=usage.source_ref,
            )
        return self._file_view(record)

    async def get_storage_info(self, file_id: str) -> FileStorageInfo:
        """通过逻辑 key 查询存储，保留现有诊断值。"""
        record = await self._require_record(file_id)
        info = await self._storage.get_file_info(key=record.storage_key)
        return FileStorageInfo(
            info.diagnostic_key if info.diagnostic_key is not None else info.key,
            info.url, info.size, info.content_type, info.etag,
        )

    async def _require_record(
        self, file_id: str, *, for_update: bool = False, allow_project_cover: bool = False,
    ) -> FileRecord:
        record = await self._metadata.get(file_id, for_update=for_update)
        if record is None:
            raise FileNotFound(entity_not_found("File"))
        if record.delete_requested_at is not None or record.deleted_at is not None:
            raise FileDeleted("File deleted")
        if record.is_project_cover and not allow_project_cover:
            raise FileNotFound(entity_not_found("File"))
        return record


def build_file_service(db: AsyncSession, *, confirmed_history=None) -> FileService:
    """把文件服务绑定到调用方已有的数据库事务和存储后端。"""
    if isinstance(db, TenantAsyncSession):
        backend = db.access.storage
    elif isinstance(db.sync_session, TenantSession):
        backend = TenantStorageBackend(storage.storage_backend, db.sync_session)
    else:
        raise ValueError("文件操作需要租户会话")
    return StudioFileService(SqlAlchemyFileMetadataRepository(db, confirmed_history=confirmed_history), backend, db.begin)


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
    stmt = select(FileItem).where(FileItem.id == file_id, await file_condition(db))
    if lock:
        stmt = stmt.with_for_update()
    file = await db.scalar(stmt.execution_options(populate_existing=True))
    from app.services.studio.file_scope import FREE_CANVAS_MCP, project_private_file_ids
    if file is None:
        raise HTTPException(status_code=404, detail=entity_not_found("File"))
    if getattr(db, 'info', {}).get(FREE_CANVAS_MCP) and await project_private_file_ids(db, {file_id}):
        raise HTTPException(status_code=404, detail=entity_not_found("File"))
    if file.delete_requested_at is not None or file.deleted_at is not None:
        raise HTTPException(status_code=410, detail="File deleted")
    if file.is_project_cover and not allow_project_cover:
        raise HTTPException(status_code=404, detail=entity_not_found("File"))
    if expected_type is not None and file.type != expected_type:
        raise HTTPException(status_code=422, detail=f"Expected {expected_type} file")
    return file
