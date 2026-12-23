"""先在租户会话中核对有效来源，再按当前项目权限投影文件和用途。"""

from fastapi import HTTPException
from sqlalchemy import LargeBinary, cast, or_, select, true

from app.core.permissions import Action, PermissionResource, PermissionUnavailable
from app.core.tenant_access import TenantAsyncSession
from app.models.studio import Chapter, FileItem, FileUsage, Project
from app.services.studio.entity_specs import entity_spec


async def _allows(db: TenantAsyncSession, project_id: str, action: Action) -> bool:
    access = db.access
    if access.policy is None:
        raise PermissionUnavailable
    resource = PermissionResource(
        kind="project", tenant_id=access.principal.membership.tenant_id,
        project_id=project_id, resource_id=project_id,
    )
    return await access.policy.allows(access.principal, action, resource)


async def require_file_project(
    db: TenantAsyncSession, project_id: str | None, action: Action, chapter_id: str | None = None,
) -> None:
    """挂接前核实真实目标及章节，不能用传入的项目号代替授权。"""
    if project_id is None:
        if chapter_id is not None:
            raise HTTPException(422, "章节缺少项目")
        return
    project = await db.get(Project, project_id)
    if project is None or project.id != project_id:
        raise HTTPException(404, "Project not found")
    if not await _allows(db, project.id, action):
        raise HTTPException(403, "无权访问此项目")
    if chapter_id is not None:
        chapter = await db.get(Chapter, chapter_id)
        if chapter is None or chapter.project_id != project.id:
            raise HTTPException(404, "Chapter not found")


async def readable_projects(db: TenantAsyncSession) -> list[str]:
    """只取当前租户的项目标识；权限服务暂不可用时中断，不能推断为有权。"""
    ids = await db.scalars(select(Project.id))
    return [key for key in ids if await _allows(db, key, "read")]


def visible_file(db: TenantAsyncSession, projects: list[str]):
    """SQL 层限定有效依据，分页、计数与按编号查询使用相同条件。"""
    principal = db.access.principal
    if principal.membership.is_tenant_admin:
        return true()
    evidence = [
        cast(FileItem.owner_user_id, LargeBinary) == bytes(principal.user.user_id, "utf-8"),
        FileItem.id.in_(select(FileUsage.file_id).where(FileUsage.project_id.in_(projects))),
        FileItem.id.in_(select(Project.cover_file_id).where(Project.id.in_(projects))),
    ]
    for kind in ("actor", "character", "scene", "prop", "costume"):
        spec = entity_spec(kind)
        model, image = spec.model, spec.image_model
        sources = select(image.file_id).join(model, model.id == getattr(image, spec.id_field)).where(
            or_(model.project_id.is_(None), model.project_id.in_(projects)),
        )
        evidence.append(FileItem.id.in_(sources))
    return or_(*evidence)


async def file_condition(db):
    """受限会话内判断文件能否被取得。"""
    if not isinstance(db, TenantAsyncSession) or db.access.principal.membership.is_tenant_admin:
        return true()
    return visible_file(db, await readable_projects(db))
