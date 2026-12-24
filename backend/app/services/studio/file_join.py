"""文件管理与旧用途入口共用的跨项目归属校验。"""

from fastapi import HTTPException
from sqlalchemy import select

from app.core.contracts.file_service import FileConflict, FileDeleted, FileNotFound
from app.core.contracts.storage import StoredFileMissing
from app.core.tenant_access import TenantAsyncSession
from app.models.generation_canvas import CanvasRunNode, GenerationCanvas
from app.models.task import TaskInput, TaskOutput
from app.models.studio import FileItem, FileUsage, Project
from app.services.studio.file_metadata import SqlAlchemyFileMetadataRepository
from app.services.studio.files import build_file_service
from app.services.studio.project_access import allows_project, require_project


async def _verified_canvas_usage(db, row: FileUsage) -> bool:
    """核对项目画布的实际引用或任务输入输出。单独登记来源不能赋予共享资格。"""
    canvas_id, _, source = row.source_ref.partition(":")
    if not row.project_id or not source:
        return False
    canvas = await db.get(GenerationCanvas, canvas_id)
    if not canvas or canvas.id != canvas_id or canvas.project_id != row.project_id or canvas.kind != "scene":
        return False
    if row.usage_kind == "canvas_content":
        return any(card["id"] == source and card["type"] in {"content.image", "content.audio", "content.video"}
                   and card.get("file_id") == row.file_id for card in canvas.document.get("cards", []))
    node_id, _, ordinal = source.partition(":")
    node = await db.get(CanvasRunNode, node_id)
    if not node or node.id != node_id or node.canvas_id != canvas_id or not node.task_id:
        return False
    if row.usage_kind == "canvas_history":
        positions = await db.scalars(select(TaskOutput.ordinal).where(
            TaskOutput.task_id == node.task_id, TaskOutput.file_id == row.file_id))
        return any(str(position) == ordinal for position in positions)
    return source == node_id and await db.scalar(select(TaskInput.task_id).where(
        TaskInput.task_id == node.task_id, TaskInput.file_id == row.file_id).limit(1)) is not None


async def _shareable_projects(db, usages):
    """只有普通原件的归属可以作为共享授权依据。对画布登记另核真伪，仍保留专属和未知保护。"""
    origins = set()
    for row in usages:
        if row.project_id and (row.usage_kind == "upload" or (
            row.usage_kind in {"generation_upload", "generated"} and not row.source_ref
        )):
            origins.add(row.project_id)
        elif row.usage_kind not in {"canvas_history", "canvas_content", "canvas_run"} or not await _verified_canvas_usage(db, row):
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


async def join_file_project(db: TenantAsyncSession, file_id: str, project_id: str) -> bool:
    """确认原件仍可用，仅登记无章节、无业务来源的项目归属。"""
    if not await check_file_join(db, file_id, project_id):
        return False
    try:
        await build_file_service(db).get_storage_info(file_id)
    except (StoredFileMissing, FileNotFound, FileDeleted) as error:
        raise HTTPException(404, "File not found") from error
    db.add(FileUsage(file_id=file_id, project_id=project_id, usage_kind="upload", source_ref=""))
    await db.flush()
    return True


async def file_join_targets(db: TenantAsyncSession, file_id: str) -> dict[str, str]:
    """预览时仅提供有操作权的项目，提交时重新鉴权。"""
    await check_file_join(db, file_id, None)
    rows = await db.execute(select(Project.id, Project.name).order_by(Project.name, Project.id))
    return {key: name for key, name in rows if await allows_project(db, key, "create")}
