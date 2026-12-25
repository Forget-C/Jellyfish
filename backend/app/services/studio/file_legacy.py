"""旧文件用途接口的归属重放保护。"""

from dataclasses import asdict
from hashlib import sha256
import json
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import select

from app.core.contracts.file_service import FilePatch, FileUsageUpdate
from app.core.tenant_access import TenantAsyncSession, request_initiator
from app.models.studio import FileUsage
from app.services.studio.file_access import require_file_project
from app.services.studio.file_join import check_file_join
from app.services.studio.file_metadata import SqlAlchemyFileMetadataRepository
from app.services.studio.files import build_file_service
from app.services.studio.file_receipts import file_confirmation, save_confirmation


def reject_system_origin(usage_kind: str | None, source_ref: str | None) -> None:
    """项目生成归属和画布处理来源只能由实际保存流程登记。"""
    kind = (usage_kind or '').strip().casefold()
    if kind == 'generated':
        raise HTTPException(status_code=422, detail='生成文件归属由系统记录')
    parts = (source_ref or '').split(':', 2)
    if (kind == 'generation_upload' and len(parts) == 3
            and parts[1].casefold() in {'media', 'processor', 'frame'}):
        raise HTTPException(status_code=422, detail='画布媒体来源由系统记录')


async def update_file_metadata(db: TenantAsyncSession, file_id: str, changes: FilePatch,
                               usage: FileUsageUpdate | None, request_id: UUID | None):
    """已确认的旧用途请求只读取现状，不重放附带的元信息变更。"""
    if usage:
        reject_system_origin(usage.usage_kind, usage.source_ref)
        if not await confirm_legacy_usage(db, file_id, usage, changes, request_id):
            changes, usage = {}, None
    return await build_file_service(db).update_file(file_id, changes, usage=usage)


async def confirm_legacy_usage(db: TenantAsyncSession, file_id: str, usage: FileUsageUpdate,
                               changes: FilePatch, request_id: UUID | None) -> bool:
    """旧用途写入也可能建立归属。无请求号时相同参数只能确认一次，反转后须显式给新号。"""
    payload = json.dumps([asdict(usage), changes], sort_keys=True)
    action = sha256(payload.encode()).hexdigest()
    key = legacy_key(db, file_id, usage.project_id, action, request_id)
    receipt, replay = await file_confirmation(db, file_id, usage.project_id, key, action)
    await require_file_project(db, usage.project_id, "create", usage.chapter_id)
    await check_file_join(db, file_id, usage.project_id)
    if replay:
        row = await db.scalar(select(FileUsage.id).where(
            FileUsage.file_id == file_id, FileUsage.project_id == usage.project_id,
            FileUsage.usage_kind == usage.usage_kind, FileUsage.source_ref == (usage.source_ref or ""),
            FileUsage.chapter_id == usage.chapter_id,
        ))
        if row is None:
            raise HTTPException(409, "原用途已变化，请使用新请求号重新确认")
        return False
    await save_confirmation(db, receipt)
    return True


def legacy_key(db, file_id, project_id, action, request_id):
    """兼容无请求号旧客户端，摘要与 UUID 不共用取值区间。"""
    if request_id:
        return str(request_id)
    intent = [request_initiator(db), file_id, project_id, action]
    return sha256(json.dumps(intent).encode()).hexdigest()


async def release_retention(db: TenantAsyncSession, file_id: str, project_id: str, request_id: UUID | None):
    """旧释放只处理画布上传。再次出现保留时拒绝用原请求删除它。"""
    key = legacy_key(db, file_id, project_id, "release", request_id)
    receipt, replay = await file_confirmation(db, file_id, project_id, key, "release")
    if replay:
        if await SqlAlchemyFileMetadataRepository(db).upload_retention_ids(file_id, project_id):
            raise HTTPException(409, "原用途已变化，请使用新请求号重新确认")
        return
    await build_file_service(db).release_upload_retention(file_id, project_id)
    await save_confirmation(db, receipt)
