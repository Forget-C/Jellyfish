"""同一外貌操作的回执和统一任务同事务提交。"""
from hashlib import sha256

from fastapi import HTTPException
from sqlalchemy import select

from app.core.tenant_access import TenantAsyncSession, request_initiator
from app.models.task import Task
from app.services.studio.asset_access import require_library_candidate, require_portrait_access
from app.services.studio.person_receipts import claim_person_request
from app.services.studio.project_access import require_project
from app.services.task_service import require_task_access
from app.services.task_visibility import TARGET_COLUMNS, TaskRead, task_reads


async def appearance_receipt(
    db: TenantAsyncSession, request_id: str | None, project_id: str | None,
    target_type: str, target_id: str, body,
):
    """仅匹配本次原始受理，不把后续重试、其他用途或分组当成原请求。"""
    if request_id is None:
        return None, []
    if not request_id.strip():
        raise HTTPException(422, "提交标识不能为空")
    if target_type == "actor_portrait":
        await require_portrait_access(db, project_id)
    elif project_id is None:
        await require_library_candidate(db, target_id, "execute")
    else:
        await require_project(db, project_id, "create")
    await require_task_access(db, project_id)
    # 与其他人物操作隔离，保持请求标识区分大小写，不受 MySQL 排序规则影响。
    key = "appearance:" + sha256(request_id.encode()).hexdigest()
    receipt, replay = await claim_person_request(
        db, key, project_id, target_type, target_id, body.model_dump(mode="json"),
    )
    if not replay:
        return {"appearance_receipt": receipt.id}, []

    marker = Task.input_snapshot["asset_image_request"]["appearance_receipt"]
    if target_type in {"appearance_text", "library_appearance_text"}:
        marker = Task.input_snapshot["appearance_receipt"]
    rows = (await db.execute(select(
        *TARGET_COLUMNS, Task.status, Task.input_snapshot["candidate_view"].label("view"),
    ).where(
        Task.initiator_user_id == request_initiator(db), Task.project_id == project_id,
        Task.target_type == target_type, Task.target_id == target_id,
        Task.retry_of_task_id.is_(None), marker.as_integer() == receipt.id,
    ))).all()
    reads = await task_reads(db, rows)
    if not rows or any(reads.get(row.id) != TaskRead.PRIVATE for row in rows):
        raise HTTPException(404, "找不到对应的外貌任务")
    for row in rows:
        await require_task_access(db, project_id, task_id=row.id)
    return None, rows
