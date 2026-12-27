"""同一外貌操作的回执和统一任务同事务提交。"""
from hashlib import sha256

from fastapi import HTTPException
from sqlalchemy import select

from app.core.contracts.generation import APPEARANCE_IMAGE_TARGETS, TRACKED_IMAGE_TARGETS
from app.core.contracts.task import TASK_STATUS_EVENT
from app.core.tenant_access import TenantAsyncSession, request_initiator
from app.core.integrations.media_provider import ProviderDataError
from app.models.character_looks import CharacterLook
from app.models.task import Task, TaskEvent, TaskInput, TaskOutput
from app.schemas.task import TaskCreatedRead
from app.services.generation.media_execution import load_media_inputs
from app.services.studio.asset_access import require_library_candidate, require_portrait_access
from app.services.studio.person_receipts import claim_person_request
from app.services.studio.project_access import require_project
from app.services.task_service import TaskService, require_task_access
from app.services.task_visibility import PORTRAIT_SLOTS, TARGET_COLUMNS, TaskRead, task_read, task_reads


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


async def _failed_image(db: TenantAsyncSession, task_id: str, *, archive=False) -> Task:
    """锁定本人实际失败的单张任务，避免重试和取回并发生成多个后继。"""
    source = await db.get(Task, task_id, with_for_update=True)
    targets = TRACKED_IMAGE_TARGETS | PORTRAIT_SLOTS if archive else APPEARANCE_IMAGE_TARGETS
    if (not source or source.id != task_id or source.kind != "image_generation"
            or source.target_type not in targets
            or await task_read(db, task_id) != TaskRead.PRIVATE):
        raise HTTPException(404, "找不到对应的外貌任务")
    await require_task_access(db, source.project_id, task_id=task_id)
    if (source.status != "failed" or source.cancel_requested_at or source.input_snapshot["operation_input"]["count"] != 1
            or await db.scalar(select(TaskOutput.task_id).where(TaskOutput.task_id == task_id).limit(1))):
        raise HTTPException(409, "仅可处理未归档的单张失败任务")
    return source


async def archive_basis(db: TenantAsyncSession, task: Task) -> Task:
    """取回、下载、登记和交付时重核最初任务，不能只核验归档后继。"""
    origin = task.input_snapshot.get("archive_source") or task.id
    original = await db.get(Task, origin)
    if (not original or await task_read(db, origin) != TaskRead.PRIVATE
            or original.status != "failed" or original.cancel_requested_at
            or (task.target_type, task.target_id, task.project_id) != (original.target_type, original.target_id, original.project_id)):
        raise HTTPException(404, "无法核实原任务")
    await require_task_access(db, original.project_id, task_id=origin)
    try:
        await load_media_inputs(db, original, archiving=True)
    except ProviderDataError as error:
        raise HTTPException(409, "原输入不可用，请重新核对") from error
    return original


async def _generated(db, original):
    """远端须有已完成回执，同步回复须有独立提交的保存阶段事实。"""
    if original.execution_mode == "remote":
        return original.remote_status == "succeeded" and bool(original.provider_task_id)
    return bool(await db.scalar(select(TaskEvent.task_id).where(
        TaskEvent.task_id == original.id, TaskEvent.type == TASK_STATUS_EVENT,
        TaskEvent.payload["stage"].as_string() == "saving",
    ).limit(1)))


async def recover_appearance(db: TenantAsyncSession, task_id: str) -> TaskCreatedRead:
    """保留失败终态，以同一批次和原始视角另记一次取回，不走生成重试。"""
    # 与移除套别按相同顺序先锁目标，再锁任务、核对原件，避免任务与文件互等。
    look_id = select(Task.target_id).where(
        Task.id == task_id, Task.target_type == "character_look_image_slot",
        Task.initiator_user_id == request_initiator(db),
    ).scalar_subquery()
    await db.scalar(select(CharacterLook.id).where(CharacterLook.id == look_id).with_for_update())
    source = await _failed_image(db, task_id, archive=True)
    original = await archive_basis(db, source)
    if source.error_code in {"archive_expired", "archive_missing"} or not await _generated(db, original):
        raise HTTPException(409, "无法按原任务取回图片")
    child = await db.scalar(select(Task).where(Task.retry_of_task_id == source.id))
    if child:
        if await task_read(db, child.id) != TaskRead.PRIVATE:
            raise HTTPException(404, "找不到对应的归档操作")
        return TaskCreatedRead(task_id=child.id, status=child.status, reused=True)
    try:
        inputs = await db.execute(select(TaskInput.role_path, TaskInput.ordinal, TaskInput.file_id)
                                  .where(TaskInput.task_id == original.id))
        snapshot = {**original.input_snapshot, "archive_source": original.id}
        if original.target_type in PORTRAIT_SLOTS:
            # 旧槽位按请求标识查回原生成。取回后继不能占用同一标识。
            snapshot.pop("asset_image_request", None)
        child = await TaskService(db).submit(
            kind=original.kind, title="取回原图并重新归档", retry_of_task_id=source.id,
            snapshot=snapshot, provider_id=original.provider_id,
            target_type=original.target_type, target_id=original.target_id, project_id=original.project_id,
            expected_target_version=original.expected_target_version, inputs=[tuple(row) for row in inputs],
        )
    except ValueError as error:
        raise HTTPException(409, "原输入不可用，请重新核对") from error
    return TaskCreatedRead(task_id=child.id, status=child.status)


async def retry_appearance(db: TenantAsyncSession, task_id: str) -> TaskCreatedRead:
    """一项明确失败只产生一个后继。后继若再次失败，需对后继另行确认。"""
    source = await _failed_image(db, task_id)
    refused = source.error_code == "generation_rejected" and not source.provider_task_id
    failed = source.error_code == "provider_failed" and source.remote_status == "failed"
    view = source.input_snapshot.get("candidate_view")
    if not view or view.get("edit_source") or source.input_snapshot.get("archive_source"):
        raise HTTPException(409, "请从原入口核对目标和输入")
    if not (refused or failed):
        raise HTTPException(409, "只能重试明确生成失败的单张图片")
    try:
        await load_media_inputs(db, source)
    except ProviderDataError as error:
        raise HTTPException(409, "原目标或输入不可用，请重新核对") from error
    # 每项为独立的单图任务，不能因为同组其他视角在途而阻止本项重试。
    child, reused = await TaskService(db).retry(task_id, request_id=task_id, reject_active=False)
    if reused and await task_read(db, child.id) != TaskRead.PRIVATE:
        raise HTTPException(404, "找不到对应的外貌任务")
    return TaskCreatedRead(task_id=child.id, status=child.status, reused=reused)
