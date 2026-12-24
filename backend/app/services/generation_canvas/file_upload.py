"""Register complete originals uploaded by an external free canvas client."""
from hashlib import file_digest, sha256
from pathlib import Path
from typing import BinaryIO
from uuid import uuid4

from anyio import to_thread
from fastapi import HTTPException

from app.core.contracts.file_service import FileUploadError
from app.core.contracts.storage import StorageFailure
from app.core.identity import InvalidMembership, IdentityUnavailable, MissingIdentity, UnknownUser
from app.core.tenant_access import TenantAsyncSession
from app.models.studio import FileItem, FileUsage
from app.schemas.canvas_files import CanvasUploadRequest
from app.services.generation_canvas.errors import diagnostic
from app.services.generation_canvas.store import CanvasStore
from app.services.studio.file_scope import CANVAS_MCP_UPLOAD_PREFIX, CANVAS_MCP_UPLOAD_USAGE
from app.services.studio.files import detect_file_type, require_available_file, resolve_download_media_type


def _identity(canvas_id: str, request: CanvasUploadRequest) -> tuple[str, str]:
    file_id = sha256(f'canvas-upload:{canvas_id}:{request.request_id}'.encode()).hexdigest()[:32]
    fingerprint = sha256(request.model_dump_json().encode()).hexdigest()
    directory = f'{CANVAS_MCP_UPLOAD_PREFIX}{canvas_id}/{file_id}/{fingerprint}'
    return file_id, directory


def validate_upload_type(request: CanvasUploadRequest) -> None:
    """Check the media class against the same filename rules used by Studio."""
    try:
        kind = detect_file_type(request.filename)
    except FileUploadError as error:
        raise diagnostic('INVALID_UPLOAD_TYPE', str(error), {}, blocks=[]) from error
    if request.media_type != kind:
        raise diagnostic('INVALID_UPLOAD_TYPE', '文件后缀与声明的媒体类型不符', {}, blocks=[])


async def lookup_upload(db: TenantAsyncSession, canvas_id: str, request: CanvasUploadRequest) -> str | None:
    """Look up the exact completed request after the caller has verified canvas scope."""
    file_id, directory = _identity(canvas_id, request)
    file = await db.get(FileItem, file_id, populate_existing=True)
    if file is None:
        return None
    if Path(file.storage_key).parent.as_posix() != directory:
        raise diagnostic('UPLOAD_REQUEST_CONFLICT', '上传请求已用于其他文件', {}, status=409, blocks=[])
    if file.delete_requested_at or file.deleted_at:
        raise diagnostic('UPLOAD_FILE_UNAVAILABLE', '原上传文件已删除，请新建上传请求', {}, status=410, blocks=[])
    await require_available_file(db, file_id=file.id, lock=False)
    return file.id


def _digest(data: BinaryIO) -> str:
    return file_digest(data, 'sha256').hexdigest()


async def save_upload(db: TenantAsyncSession, canvas_id: str, request: CanvasUploadRequest, *,
                      data: BinaryIO, size: int | None) -> str:
    """Serialize uploads on their canvas and publish only verified complete bytes."""
    if size != request.size_bytes or await to_thread.run_sync(_digest, data) != request.sha256:
        raise diagnostic('UPLOAD_CONTENT_MISMATCH', '文件长度或 SHA-256 与上传声明不一致', {}, blocks=[])
    await to_thread.run_sync(data.seek, 0)
    store = CanvasStore(db, None)
    await store.ensure_access(canvas_id)
    result = await lookup_upload(db, canvas_id, request)
    if result is not None:
        return result

    # Reserve a new object key for each transfer attempt. An orphan sweep of
    # older attempts cannot remove this upload or race an overwrite.
    await db.rollback()
    file_id, directory = _identity(canvas_id, request)
    key = f'{directory}/{uuid4().hex}{Path(request.filename).suffix.lower()}'
    content_type = resolve_download_media_type(request.filename)
    try:
        await db.access.storage.upload_file(key=key, data=data, content_type=content_type, sha256=request.sha256)
    except (OSError, StorageFailure) as error:
        raise diagnostic('UPLOAD_STORAGE_FAILED', '文件上传失败，可使用原请求重试', {},
                         status=503, blocks=[]) from error

    # Only the winner registers the file and its origin. An unregistered
    # staged key can be removed by the existing orphan scan.
    try:
        await db.access.verify_member()
    except (InvalidMembership, MissingIdentity, UnknownUser) as exc:
        raise HTTPException(403, 'Canvas upload scope changed') from exc
    except IdentityUnavailable as exc:
        raise HTTPException(503, '暂时无法核实身份') from exc
    await store.get(canvas_id, lock=True)
    result = await lookup_upload(db, canvas_id, request)
    if result is not None:
        return result
    db.add(FileItem(owner_user_id=db.access.principal.user.user_id, id=file_id, type=request.media_type,
                    name=Path(request.filename).stem, storage_key=key,
                    content_type=content_type, size_bytes=request.size_bytes, content_hash=request.sha256))
    await db.flush()
    db.add(FileUsage(file_id=file_id, usage_kind=CANVAS_MCP_UPLOAD_USAGE, source_ref=canvas_id))
    await db.flush()
    return file_id
