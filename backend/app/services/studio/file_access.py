"""先在租户会话中核对有效来源，再按当前项目权限投影文件和用途。"""

from fastapi import HTTPException
from sqlalchemy import LargeBinary, and_, case, cast, or_, select, true

from app.core.permissions import Action
from app.core.tenant_access import TenantAsyncSession
from app.models.studio import Chapter, FileItem, FileUsage, Project
from app.models.task import Task, TaskOutput
from app.services.studio.entity_specs import entity_spec
from app.services.studio.project_access import readable_projects, require_project


async def require_file_project(
    db: TenantAsyncSession, project_id: str | None, action: Action, chapter_id: str | None = None,
) -> None:
    """挂接前核实真实目标及章节，不能用传入的项目号代替授权。"""
    if project_id is None:
        if chapter_id is not None:
            raise HTTPException(422, "章节缺少项目")
        return
    project = await require_project(db, project_id, action)
    if chapter_id is not None:
        chapter = await db.get(Chapter, chapter_id)
        if chapter is None or chapter.project_id != project.id:
            raise HTTPException(404, "Chapter not found")


def _read_evidence(db: TenantAsyncSession, projects: list[str]):
    """详情与可见范围共用同一组授权条件，只公开命中的依据类别。"""
    principal = db.access.principal
    # 任务输出在发布前就应受原任务保护。项目素材不能因发起人相同而脱离项目权限。
    own_outputs = select(TaskOutput.file_id).join(Task, Task.id == TaskOutput.task_id).where(
        Task.target_removed.is_(False),
        cast(Task.initiator_user_id, LargeBinary) == principal.user.user_id.encode(),
        or_(Task.project_id.in_(projects), and_(
            Task.project_id.is_(None), Task.is_legacy.is_(False),
            Task.target_type.in_(("canvas_node", "experiment_session", "library_appearance_candidate", "actor_portrait")),
        )),
    )
    evidence = [
        (cast(FileItem.owner_user_id, LargeBinary) == principal.user.user_id.encode(), "owner"),
        (FileItem.id.in_(select(FileUsage.file_id).where(FileUsage.project_id.in_(projects))), "project"),
        (FileItem.id.in_(select(Project.cover_file_id).where(Project.id.in_(projects))), "project"),
        (FileItem.id.in_(own_outputs), "task"),
    ]
    for kind in ("actor", "character", "scene", "prop", "costume"):
        spec = entity_spec(kind)
        model, image = spec.model, spec.image_model
        sources = select(image.file_id).join(model, model.id == getattr(image, spec.id_field)).where(
            or_(model.project_id.is_(None), model.project_id.in_(projects)),
        )
        evidence.append((FileItem.id.in_(sources), "asset"))
    return evidence


def visible_file(db: TenantAsyncSession, projects: list[str]):
    """SQL 层限定有效依据，分页、计数与按编号查询使用相同条件。"""
    if db.access.principal.membership.is_tenant_admin:
        return true()
    return or_(*(condition for condition, _ in _read_evidence(db, projects)))


async def file_read_basis(db: TenantAsyncSession, file_id: str) -> str | None:
    """仅报告一项有效依据，避免从结果推算其他使用方。"""
    if db.access.principal.membership.is_tenant_admin:
        return "tenant_admin"
    evidence = _read_evidence(db, await readable_projects(db))
    return await db.scalar(select(case(*evidence)).select_from(FileItem).where(FileItem.id == file_id))


async def file_condition(db):
    """受限会话内判断文件能否被取得。"""
    if not isinstance(db, TenantAsyncSession):
        raise ValueError("文件读取需要租户会话")
    if db.access.principal.membership.is_tenant_admin:
        return true()
    return visible_file(db, await readable_projects(db))
