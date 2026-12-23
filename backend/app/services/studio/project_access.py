"""在受限会话中按真实项目或租户下的创建目标判断项目资格。"""

from fastapi import HTTPException
from sqlalchemy import select

from app.core.permissions import Action, PermissionResource, PermissionUnavailable
from app.core.tenant_access import TenantAsyncSession
from app.models.studio import Chapter, Project


async def allows_project(db: TenantAsyncSession, project_id: str | None, action: Action) -> bool:
    """已有项目仅传本租户内已核实的真实归属；创建资格传空。"""
    access = db.access
    if access.policy is None:
        raise PermissionUnavailable
    resource = PermissionResource(
        kind="project" if project_id is not None else "new_project", tenant_id=access.principal.membership.tenant_id,
        project_id=project_id, resource_id=project_id,
    )
    return await access.policy.allows(access.principal, action, resource)


async def require_project_creation(db: TenantAsyncSession) -> None:
    """创建项目与已有项目操作分别授权。"""
    if not await allows_project(db, None, "create"):
        raise HTTPException(403, "无权新建项目")


async def readable_projects(db: TenantAsyncSession) -> list[str]:
    """只取当前租户的项目标识；权限服务暂不可用时中断，不能推断为有权。"""
    ids = await db.scalars(select(Project.id))
    return [key for key in ids if await allows_project(db, key, "read")]


async def require_project(db: TenantAsyncSession, project_id: str, action: Action, *, lock=False, missing_status: int = 404) -> Project:
    """先按当前范围定位真实项目，拒绝数据库排序规则匹配的其他标识。"""
    project = await db.get(Project, project_id, with_for_update=lock)
    if project is None or project.id != project_id:
        raise HTTPException(missing_status, "Project not found")
    if not await allows_project(db, project.id, action):
        raise HTTPException(403, "无权访问此项目")
    return project


async def require_chapter(db: TenantAsyncSession, chapter_id: str, action: Action, *, lock=False) -> Chapter:
    """从租户内定位真实章节，写入时先锁定再核权，避免沿用等待前的资格。"""
    chapter = await db.get(Chapter, chapter_id, with_for_update=lock)
    if chapter is None or chapter.id != chapter_id:
        raise HTTPException(404, "Chapter not found")
    if not await allows_chapter(db, chapter, action):
        raise HTTPException(403, "无权访问此章节")
    return chapter


async def allows_chapter(db: TenantAsyncSession, chapter: Chapter, action: Action) -> bool:
    """对当前会话已定位的章节区分只读核对和可写操作。"""
    access = db.access
    if access.policy is None:
        raise PermissionUnavailable
    target = PermissionResource(kind="chapter", tenant_id=access.principal.membership.tenant_id,
                                project_id=chapter.project_id, resource_id=chapter.id)
    return await access.policy.allows(access.principal, action, target)


async def allows_story(db: TenantAsyncSession, project_id: str, action: Action) -> bool:
    """图谱入口和章节补查共用项目资料资格，不使用任务快照代替当前权限。"""
    project = await db.get(Project, project_id)
    if project is None or project.id != project_id:
        raise HTTPException(404, "项目不存在")
    access = db.access
    if access.policy is None:
        raise PermissionUnavailable
    resource = PermissionResource(kind="story", tenant_id=access.principal.membership.tenant_id,
                                  project_id=project.id, resource_id=project.id)
    return await access.policy.allows(access.principal, action, resource)
