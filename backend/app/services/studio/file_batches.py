"""批量删除的核对清单不具备独立授权效力。只在单件事务内落定受理结果。"""

from fastapi import HTTPException
from sqlalchemy import LargeBinary, cast, select
from sqlalchemy.exc import IntegrityError

from app.core.contracts.file_service import FileConflict, FileNotFound
from app.core.tenant_access import TenantAsyncSession, request_initiator
from app.models.studio_file_usages import FileDeletionBatch as Batch
from app.schemas.studio.files import FileBatchManifest
from app.services.studio.file_locations import request_file_deletion
from app.services.studio.project_access import require_project


async def register_batch(db: TenantAsyncSession, batch_id: str, body: FileBatchManifest):
    """同号不可重新登记，即使原件已清理。"""
    if body.project_id:
        await require_project(db, body.project_id, "delete")
    db.add(Batch(batch_id=batch_id, project_id=body.project_id, initiator_user_id=request_initiator(db),
                 revisions=body.revisions, results={}))
    try:
        await db.flush()
    except IntegrityError as error:
        if "uq_file_deletion_batch" not in str(error.orig) and "file_deletion_batches.batch_id" not in str(error.orig):
            raise
        raise HTTPException(409, "请查回原申请") from error


async def batch_receipt(db: TenantAsyncSession, project_id: str | None, batch_id: str | None):
    """按本人及入口重读，不从其他申请造成的文件状态推断受理结果。"""
    if project_id:
        await require_project(db, project_id, "read")
    query = select(Batch).where(cast(Batch.initiator_user_id, LargeBinary) == request_initiator(db).encode(),
                                Batch.project_id == project_id)
    if project_id:
        query = query.where(cast(Batch.project_id, LargeBinary) == project_id.encode())
    target = query.where(Batch.batch_id == batch_id) if batch_id else query
    batch = await db.scalar(target.order_by(Batch.id.desc()).limit(1))
    if not batch:
        return None
    older = await db.scalar(query.with_only_columns(Batch.batch_id).where(
        Batch.id < batch.id,
    ).order_by(Batch.id.desc()).limit(1))
    return {"batch_id": batch.batch_id, "older_batch_id": older, "results": {
        key: "unknown" if key not in batch.results else "accepted" if batch.results[key] else "rejected"
        for key in batch.revisions
    }}


async def submit_batch_item(db: TenantAsyncSession, batch_id: str, file_id: str, project_id: str | None,
                            revision: str | None, **confirmation) -> bool:
    """锁定本人原单。已处理项拒绝再次执行，拒绝时回滚解除归属等中间写入。"""
    batch = await db.scalar(select(Batch).where(Batch.batch_id == batch_id).with_for_update())
    if not batch or batch.initiator_user_id != request_initiator(db):
        raise FileConflict("请查回原申请")
    if ((batch.project_id and batch.project_id != project_id)
            or not revision or batch.revisions.get(file_id) != revision or file_id in batch.results):
        raise FileConflict("请查回原申请")
    try:
        async with db.begin_nested():
            await request_file_deletion(db, file_id, project_id, batch_revision=revision, **confirmation)
        accepted = True
    except (FileConflict, FileNotFound):
        accepted = False
    except HTTPException as error:
        if error.status_code not in {403, 404, 409}:
            raise
        accepted = False
    batch.results = {**batch.results, file_id: accepted}
    return accepted
