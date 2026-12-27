"""任务回查按实际目标授权。共享进度与已发布媒体不授予原输入或事件的读取权。"""

from enum import Enum

from fastapi import HTTPException
from sqlalchemy import select

from app.core.permissions import PermissionResource, PermissionUnavailable
from app.core.tenant_access import TenantAsyncSession
from app.models.experiment_sessions import ExperimentSession
from app.models.generation_canvas import GenerationCanvas
from app.models.studio import Chapter, Project
from app.models.task import Task
from app.services.studio.asset_task_access import ASSET_IMAGE_TARGETS, ASSET_TASK_TARGETS, verified_task_project
from app.services.task_sources import resolve_task_sources
from app.services.studio.project_access import allows_project

PORTRAIT_SLOTS = {"actor_image_slot", "character_image_slot"}


class TaskRead(Enum):
    """管理核查不允许沿失效关联回跳。"""

    PRIVATE = "private"
    SHARED = "shared"
    LEGACY = "legacy"


TARGET_COLUMNS = (
    Task.id, Task.initiator_user_id, Task.project_id, Task.target_type, Task.target_id,
    select(ExperimentSession.owner_user_id).where(
        ExperimentSession.id == Task.target_id, Task.target_type == "experiment_session",
    ).correlate(Task).scalar_subquery().label("session_owner"),
    Task.input_snapshot["chapter_batch"]["id"].as_string().label("batch_id"),
    Task.input_snapshot["task_public_metadata"]["chapter_id"].as_string().label("batch_chapter_id"),
    Task.is_legacy, Task.target_removed, Task.created_at, Task.input_snapshot["target_parent_id"].as_string().label("target_parent_id"),
)
_SHARED = {*ASSET_IMAGE_TARGETS, "directing_chapter", "directing_sequence", "directing_unit", "directing_image",
           "canvas_node", "canvas_check_report"}
_SOURCE_REQUIRED = (_SHARED - ASSET_IMAGE_TARGETS) | {
    "chapter_analysis", "script_simplification", "consistency_check", "script_optimization",
    "storyboard_draft", "storyboard_division", "storyboard_objects",
}


async def task_reads(db: TenantAsyncSession, rows, *, portrait_history=False) -> dict[str, TaskRead]:
    """重复的项目定位合并，权限仍逐一按任务判断。"""
    access = db.access
    if access.policy is None:
        raise PermissionUnavailable
    principal = access.principal
    sources = await resolve_task_sources(db, [r for r in rows if r.target_type in _SOURCE_REQUIRED])
    projects = {r.project_id for r in rows if r.project_id}
    existing = {}
    if projects:
        existing = dict((await db.execute(select(Project.id, Project.created_at).where(Project.id.in_(projects)))).all())
    # 私有批次回执也含原句和项目依据，逐章撤权后不能通过通用任务入口绕过。
    chapters = {r.batch_chapter_id for r in rows if r.batch_id}
    parents = dict((await db.execute(select(Chapter.id, Chapter.project_id).where(
        Chapter.id.in_(chapters)))).all()) if chapters else {}
    allowed = {}
    for row in rows:
        owner = row.initiator_user_id == principal.user.user_id
        project = row.project_id
        legacy_admin = row.is_legacy and principal.membership.is_tenant_admin
        # 仅历史列表、结果和原回执可查已移除的项目档案照。秒级时间重叠无法排除
        # 同号项目重建，不能据此恢复授权。事件、采用和执行仍要求原目标有效。
        retired = (portrait_history and row.target_removed and owner and not row.is_legacy
                   and row.target_type in PORTRAIT_SLOTS and row.target_parent_id and row.target_id
                   and project and project in existing and existing[project] < row.created_at
                   and await allows_project(db, project, "read"))
        if row.target_removed and not retired:
            if legacy_admin:
                allowed[row.id] = TaskRead.LEGACY
            continue
        if not retired and row.target_type in ASSET_TASK_TARGETS:
            try:
                project = await verified_task_project(db, row.id, project, "read")
            except HTTPException as exc:
                if exc.status_code != 404:
                    raise
                continue
            if project and not row.project_id:
                parent = await db.get(Project, project)
                if parent and parent.id == project:
                    existing[project] = parent.created_at
        elif row.target_type == "experiment_session":
            if not row.session_owner or (row.session_owner != principal.user.user_id
                                         and not (owner and principal.membership.is_tenant_admin)):
                continue
        elif row.target_type in _SOURCE_REQUIRED:
            source = sources.get(row.id)
            # 本人自由画布删除后仅保留任务摘要和已发布成果，不再导航或返回旧输入。
            if source and source.kind == "deleted_canvas" and not project and owner and not row.is_legacy:
                allowed[row.id] = TaskRead.SHARED
                continue
            if not source or source.kind in {"deleted_canvas", "project"} or source.project_id != project:
                if legacy_admin:
                    allowed[row.id] = TaskRead.LEGACY
                continue
            if source.kind == "generation_canvas" and not project:
                canvas = await db.get(GenerationCanvas, source.canvas_id)
                if not canvas or canvas.owner_user_id != principal.user.user_id:
                    continue
        if project:
            if project not in existing or existing[project] > row.created_at:
                if legacy_admin:
                    allowed[row.id] = TaskRead.LEGACY
                continue
            resource = PermissionResource(kind="task", tenant_id=principal.membership.tenant_id,
                                          project_id=project, resource_id=row.id)
            if not await access.policy.allows(principal, "read", resource):
                continue
        elif row.is_legacy:
            if legacy_admin:
                allowed[row.id] = TaskRead.LEGACY
            continue
        if row.batch_id:
            if not owner or not project or parents.get(row.batch_chapter_id) != project:
                continue
            chapter = PermissionResource(kind="chapter", tenant_id=principal.membership.tenant_id,
                                         project_id=project, resource_id=row.batch_chapter_id)
            story = PermissionResource(kind="story", tenant_id=principal.membership.tenant_id,
                                       project_id=project, resource_id=project)
            if not await access.policy.allows(principal, "read", chapter) or not await access.policy.allows(
                    principal, "read", story):
                continue
        if owner:
            allowed[row.id] = TaskRead.PRIVATE
        elif project and row.target_type in _SHARED:
            allowed[row.id] = TaskRead.SHARED
    return allowed


async def task_read(db: TenantAsyncSession, task_id: str) -> TaskRead | None:
    """单项授权也读取完整的批次与目标投影，不能以 Task 实体代替查询行。"""
    rows = (await db.execute(select(*TARGET_COLUMNS).where(Task.id == task_id))).all()
    return (await task_reads(db, rows)).get(task_id)
