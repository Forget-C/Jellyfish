"""准备项目专属图片，并为不再使用的封面登记清理。"""
from datetime import UTC, datetime
from uuid import uuid4

from anyio import to_thread
from fastapi import HTTPException, UploadFile
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.tenant_access import TenantAsyncSession
from app.core.contracts.storage import StoredFileMissing
from app.models.studio import FileItem
from app.services.studio.files import require_available_file
from app.services.studio.image_upload import MAX_IMAGE_BYTES, image_format


async def require_cover_source(db: AsyncSession, file_id: str, *, lock: bool = True) -> FileItem:
    """失效源图在保存时提示重新选择。"""
    try:
        return await require_available_file(db, file_id=file_id, expected_type="image", lock=lock)
    except HTTPException as exc:
        if exc.status_code in (404, 410):
            raise HTTPException(exc.status_code, "源图片已不可用，请重新选择封面") from exc
        raise


async def prepare_cover(
    db: TenantAsyncSession, source_id: str | None, file: UploadFile | None,
) -> FileItem | None:
    """在获取写锁前准备字节。事务失败时，文件清理 Worker 可回收未登记对象。"""
    if file is not None:
        name = file.filename or "项目封面"
        data = await file.read(MAX_IMAGE_BYTES + 1)
    elif source_id is not None:
        source = await require_cover_source(db, source_id, lock=False)
        name = source.name
        try:
            data = await db.access.storage.download_file(key=source.storage_key, max_bytes=MAX_IMAGE_BYTES + 1)
        except StoredFileMissing as exc:
            raise HTTPException(410, "源图片已不可用，请重新选择封面") from exc
    else:
        return None
    if len(data) > MAX_IMAGE_BYTES:
        raise HTTPException(413, "封面图片不能超过 20 MB")
    suffix, media_type = await to_thread.run_sync(image_format, data, "封面图片")
    file_id = uuid4().hex
    key = f"files/{file_id}.{suffix}"
    await db.access.storage.upload_file(key=key, data=data, content_type=media_type)
    return FileItem(id=file_id, name=name[:255], type="image", content_type=media_type,
                    size_bytes=len(data), storage_key=key, is_project_cover=True)


async def retire_cover(db: AsyncSession, file_id: str | None) -> None:
    """与项目修改一起登记删除，由文件清理 Worker 回收对象。"""
    if file_id:
        await db.execute(update(FileItem).where(
            FileItem.id == file_id, FileItem.is_project_cover.is_(True),
            FileItem.delete_requested_at.is_(None),
        ).values(delete_requested_at=datetime.now(UTC).replace(tzinfo=None)))
