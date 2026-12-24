"""同一文件锁内认领归属请求，回执与实际变更共用调用方事务。"""

from fastapi import HTTPException
from sqlalchemy import func, or_, select

from app.core.tenant_access import TenantAsyncSession, flush_request, request_initiator
from app.models.studio import FileItem, FileUsage
from app.models.studio_file_usages import FileProjectReceipt
from app.services.studio.project_access import require_project


async def file_confirmation(db: TenantAsyncSession, file_id: str, project_id: str,
                            request_id: str, action: str) -> tuple[FileProjectReceipt, bool]:
    """按项目、原件顺序加锁；已移除后可能失去原件可见性，仍允许原发起人核对自己的回执。"""
    await require_project(db, project_id, "delete" if action in {"remove", "release"} else "create", lock=True)
    key = await db.scalar(select(FileItem.id).where(FileItem.id == file_id).with_for_update())
    if key != file_id:
        raise HTTPException(404, "File not found")
    actor = request_initiator(db)
    receipt = await db.scalar(select(FileProjectReceipt).where(FileProjectReceipt.request_id == request_id))
    if receipt:
        if (receipt.initiator_user_id, receipt.file_id, receipt.project_id, receipt.action) != (
            actor, file_id, project_id, action,
        ):
            raise HTTPException(409, "请重新确认文件和项目")
        return receipt, True
    return FileProjectReceipt(request_id=request_id, initiator_user_id=actor, file_id=file_id,
                              project_id=project_id, action=action, changed=True), False


async def save_confirmation(db: TenantAsyncSession, receipt: FileProjectReceipt) -> None:
    """并发跨文件占用同一请求号时回滚本次事务。"""
    await flush_request(db, receipt, HTTPException(409, "请重新确认文件和项目"))


async def current_membership(db: TenantAsyncSession, file_id: str, project_id: str) -> bool:
    """仅在已核对回执后读取该项目的当前归属。"""
    return await db.scalar(select(FileUsage.id).where(
        FileUsage.file_id == file_id, FileUsage.project_id == project_id,
    ).limit(1)) is not None


async def file_project_result(db: TenantAsyncSession, file_id: str, project_id: str,
                              request_id: str, action: str):
    """缺少原始回执时不能由当前归属反推本次提交成功。"""
    receipt, replay = await file_confirmation(db, file_id, project_id, request_id, action)
    if not replay:
        raise HTTPException(404, "未查到该归属请求")
    return {"changed": receipt.changed, "present": await current_membership(db, file_id, project_id)}


def known_upload_ids(file_ids):
    """独立上传有持有人。项目首笔变更即解除才认原归属，后加再移除不能补证。"""
    first = select(func.min(FileProjectReceipt.id)).where(
        FileProjectReceipt.file_id.in_(file_ids), FileProjectReceipt.changed.is_(True),
    ).group_by(FileProjectReceipt.file_id, FileProjectReceipt.project_id)
    released = select(FileProjectReceipt.file_id).where(
        FileProjectReceipt.id.in_(first), FileProjectReceipt.action.in_(("remove", "release")),
    )
    return select(FileItem.id).where(
        FileItem.id.in_(file_ids), or_(FileItem.owner_user_id != "", FileItem.id.in_(released)),
    )
