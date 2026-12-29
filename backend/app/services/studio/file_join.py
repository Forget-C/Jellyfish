"""文件管理与旧用途入口共用的跨项目归属校验。"""

from fastapi import HTTPException
from sqlalchemy import select
from pydantic import ValidationError

from app.core.contracts.file_service import FileConflict, FileDeleted, FileNotFound
from app.core.contracts.storage import StoredFileMissing
from app.core.tenant_access import TenantAsyncSession
from app.services.studio.file_usages import ordinary_ownership, removable_upload, verified_canvas_usage
from app.models.task import Task, TaskInput, TaskOutput
from app.models.generation_canvas import GenerationCanvas
from app.services.generation_canvas.file_usage import current_file_usage
from app.services.generation_canvas.files import canvas_usage_chapter
from app.models.studio import FileItem, FileUsage, Project
from app.services.studio.file_receipts import file_confirmation, save_confirmation
from app.services.studio.file_scope import private_library_candidate
from app.services.studio.file_metadata import SqlAlchemyFileMetadataRepository
from app.services.studio.files import build_file_service
from app.services.studio.project_access import allows_project, require_project


async def _shareable_projects(db, usages):
    """只有普通原件的归属可以作为共享授权依据。对画布登记另核真伪，仍保留专属和未知保护。"""
    origins = set()
    for row in usages:
        if row.project_id and ordinary_ownership(row):
            origins.add(row.project_id)
        elif row.usage_kind not in {"canvas_history", "canvas_content", "canvas_run"} or not await verified_canvas_usage(db, row):
            raise HTTPException(403, "无权共享此文件")
    if usages and not origins:
        raise HTTPException(403, "无权共享此文件")
    return origins


async def check_file_join(db: TenantAsyncSession, file_id: str, project_id: str | None) -> bool:
    """锁定真实文件并校验目标；已有归属不需要从其他项目再次授权。"""
    if project_id is not None:
        await require_project(db, project_id, "create", lock=True)
    metadata = SqlAlchemyFileMetadataRepository(db)
    record = await metadata.get(file_id, for_update=project_id is not None)
    if not record or record.id != file_id or record.is_project_cover:
        raise HTTPException(404, "File not found")
    if record.deleted_at or record.delete_requested_at:
        raise HTTPException(410, "File deleted")
    usages = list(await db.scalars(select(FileUsage).where(FileUsage.file_id == file_id)))
    if project_id is not None and any(row.project_id == project_id for row in usages):
        return False
    if await private_library_candidate(db, file_id):
        raise HTTPException(403, "库候选尚未采用")
    origins = await _shareable_projects(db, usages)
    principal = db.access.principal
    owner = await db.scalar(select(FileItem.owner_user_id).where(FileItem.id == file_id))
    if not principal.membership.is_tenant_admin and owner != principal.user.user_id:
        for origin in origins:
            if await allows_project(db, origin, "update"):
                break
        else:
            raise HTTPException(403, "无权共享此文件")
    try:
        await metadata.require_unreferenced(record, ignored_usage_ids=tuple(row.id for row in usages))
    except FileConflict as error:
        raise HTTPException(403, "无权共享此文件") from error
    return True


async def join_file_project(db: TenantAsyncSession, file_id: str, project_id: str, request_id: str) -> bool:
    """确认原件仍可用，仅登记无章节、无业务来源的项目归属。"""
    receipt, replay = await file_confirmation(db, file_id, project_id, request_id, "join")
    if replay:
        return receipt.changed
    if not await check_file_join(db, file_id, project_id):
        receipt.changed = False
        await save_confirmation(db, receipt)
        return False
    try:
        await build_file_service(db).get_storage_info(file_id)
    except (StoredFileMissing, FileNotFound, FileDeleted) as error:
        raise HTTPException(404, "File not found") from error
    db.add(FileUsage(file_id=file_id, project_id=project_id, usage_kind="upload", source_ref=""))
    await save_confirmation(db, receipt)
    return True


async def file_join_targets(db: TenantAsyncSession, file_id: str) -> dict[str, str]:
    """预览时仅提供有操作权的项目，提交时重新鉴权。"""
    await check_file_join(db, file_id, None)
    rows = await db.execute(select(Project.id, Project.name).order_by(Project.name, Project.id))
    return {key: name for key, name in rows if await allows_project(db, key, "create")}


async def remove_file_project(db: TenantAsyncSession, file_id: str, project_id: str, request_id: str) -> None:
    """与加入按相同顺序锁定项目和原件，只解除该项目可核实的目录登记。"""
    receipt, replay = await file_confirmation(db, file_id, project_id, request_id, "remove")
    if replay:
        return
    metadata = SqlAlchemyFileMetadataRepository(db)
    record = await metadata.get(file_id, for_update=True)
    if not record or record.id != file_id or record.is_project_cover:
        raise HTTPException(404, "File not found")
    if record.deleted_at or record.delete_requested_at:
        raise HTTPException(410, "File deleted")
    usages = list(await db.scalars(select(FileUsage).where(
        FileUsage.file_id == file_id, FileUsage.project_id == project_id,
    )))
    if not usages:
        raise HTTPException(404, "File not found")
    ids = tuple(row.id for row in usages if removable_upload(row) and row.project_id == project_id)
    await metadata.require_unreferenced(record, project_id=project_id, ignored_usage_ids=ids)
    await _require_project_released(db, file_id, project_id)
    await metadata.remove_upload_retention(ids)
    await save_confirmation(db, receipt)


async def _require_project_released(db, file_id, project_id):
    """移除不释放历史。核对真实任务与场次画布，不依赖可见位置或目录登记的完整性。"""
    for relation in (TaskInput, TaskOutput):
        query = select(relation.task_id).join(Task, Task.id == relation.task_id).where(
            relation.file_id == file_id, Task.project_id == project_id,
        )
        if await db.scalar(query.limit(1)) is not None:
            raise FileConflict("本项目仍保留任务记录")
    canvases = await db.scalars(select(GenerationCanvas).where(GenerationCanvas.project_id == project_id))
    for canvas in canvases:
        try:
            await canvas_usage_chapter(db, canvas)
            usage = await current_file_usage(db, canvas, {file_id})
        except (HTTPException, ValidationError) as error:
            raise FileConflict("无法核实本项目的画布使用") from error
        if usage.get(file_id):
            raise FileConflict("本项目画布仍在使用")
