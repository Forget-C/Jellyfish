"""调度只保留领取凭据。按原成员恢复后才打开任务输入及执行会话。"""

from dataclasses import dataclass

from fastapi import HTTPException
from sqlalchemy import LargeBinary, cast, select
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from app.core.contracts.generation import APPEARANCE_IMAGE_TARGETS
from app.core.contracts.task import OperationSource
from app.core.identity import (
    IdentityProvider, IdentityUnavailable, InvalidMembership, MissingIdentity, UnknownUser,
)
from app.core.permissions import PermissionPolicy, PermissionUnavailable
from app.core.tenant_access import TenantAccess, TenantSession
from app.models.directing import StoryboardDraft
from app.models.generation_canvas import CanvasCheckReport, CanvasRunNode, GenerationCanvas
from app.models.studio import Chapter, Project
from app.services.studio.asset_task_access import ASSET_TASK_TARGETS
from app.services.task_sources import resolve_task_sources
from app.models.task import Task
from app.services.task_service import (
    AWAITING_SOURCE, AWAITING_STORYBOARD_ANSWER, TaskService, require_task_access, utcnow,
)


def scheduler_session(engine, tenant_id):
    """不构造用户或管理员。仅用于当前租户的队列维护。"""
    return AsyncSession(engine, sync_session_class=TenantSession, tenant_id=tenant_id,
                        autoflush=False, expire_on_commit=False)


async def maintain_queue(sessions, *, restart: str | None = None):
    """跨租户仅发现需收尾的范围，各租户独立恢复或过期。"""
    async with sessions() as db:
        engine = db.bind
        # MySQL 默认排序规则会在 DISTINCT 时合并仅大小写不同的租户。
        stmt = select(Task.tenant_id, cast(Task.tenant_id, LargeBinary).label("exact_tenant")).where(
            Task.status.in_(("running", "queued")), Task.tenant_id.is_not(None),
        )
        if not restart:
            stmt = stmt.where(Task.deadline_at <= utcnow())
        tenants = list(await db.scalars(stmt.distinct()))
    for tenant_id in tenants:
        async with scheduler_session(engine, tenant_id) as queue, queue.begin():
            if restart:
                await TaskService(queue).interrupt_previous_workers(worker_id=restart)
            else:
                await TaskService(queue).expire_tasks()


async def _execution_target(db, task_id):
    """任务列中的类型和编号只用于定位。新旧请求均核实真正目标，不能仅凭项目导航开始执行。"""
    task = (await db.execute(select(
        Task.id, Task.target_id, Task.target_type, Task.project_id, Task.created_at, Task.initiator_user_id,
        Task.input_snapshot["task_public_metadata"].label("metadata"),
        Task.input_snapshot["agent_request_id"].as_string().label("request_id"),
        Task.input_snapshot["canvas_id"].as_string().label("canvas_id"),
    ).where(Task.id == task_id))).one_or_none()
    if not task or not task.target_id or not task.target_type:
        return False
    if task.project_id:
        project = await db.get(Project, task.project_id)
        if not project or project.created_at > task.created_at:
            return False
    return await _verify_target_type(db, task)


async def _verify_target_type(db, task):
    """项目归属存在后，按目标类型核对实际资源。"""
    kind = task.target_type
    if kind == "shooting_direction":
        from app.services.chapters.plan_direction import verify_direction
        await verify_direction(db, task.project_id, task.target_id, task.metadata, task_id=task.id)
        return True
    if kind in ASSET_TASK_TARGETS or kind in {
        "experiment_session", *APPEARANCE_IMAGE_TARGETS, "appearance_text", "library_appearance_text",
    }:
        # require_task_access 已逐项核实槽位、父资产、实验室或候选的实际项目。
        return True
    if kind in {"storyboard_clues", "storyboard_notes", "storyboard_note_extraction", "storyboard_organization"}:
        return bool(await db.scalar(select(StoryboardDraft.id).join(Chapter).where(
            StoryboardDraft.id == task.target_id, Chapter.project_id == task.project_id,
            StoryboardDraft.created_at <= task.created_at,
        )))
    if kind in {"text_simplification", "text_consistency_check", "text_optimization"} and not task.project_id:
        # 独立文本入口以请求号为目标，不能把缺项目导航的新建稿当成独立请求。
        metadata = task.metadata or {}
        return (isinstance(metadata, dict) and not metadata.get("project_id") and not metadata.get("draft_id")
                and task.request_id == task.target_id)
    return await _execution_source(db, task)


async def _execution_source(db, task):
    """沿现有任务来源复核项目、章节、草稿及画布，不按相同标题恢复。"""
    if task.target_type.endswith("_image_slot"):
        # 未登记的槽位没有可信的父资产映射，不能按普通导航解析。
        return False
    if task.target_type in {"canvas_node", "canvas_check_report"}:
        target = CanvasRunNode if task.target_type == "canvas_node" else CanvasCheckReport
        canvas_id = await db.scalar(select(target.canvas_id).where(target.id == task.target_id))
    elif task.target_type == "canvas_processor":
        canvas_id = task.canvas_id
    else:
        source = (await resolve_task_sources(db, [task])).get(task.id)
        if not source or source.project_id != task.project_id or source.kind in {
                "project", "storyboard_stale", "deleted_canvas"}:
            return False
        if source.chapter_id:
            chapter = await db.get(Chapter, source.chapter_id)
            if not chapter or chapter.project_id != task.project_id or chapter.created_at > task.created_at:
                return False
        return bool(task.project_id)
    canvas = (await db.execute(select(
        GenerationCanvas.project_id, GenerationCanvas.created_at, GenerationCanvas.owner_user_id,
    ).where(GenerationCanvas.id == canvas_id))).one_or_none()
    if not canvas or canvas.project_id != task.project_id:
        return False
    # MySQL 的画布保留微秒，任务只存到秒。同秒不能仅凭丢失的精度判定目标已重建。
    created = canvas.created_at if task.created_at.microsecond else canvas.created_at.replace(microsecond=0)
    return created <= task.created_at and bool(task.project_id or canvas.owner_user_id == task.initiator_user_id)


@dataclass(frozen=True)
class TaskClaim:
    """从候选范围取得原用户，不跨外部授权调用持有数据库行锁。"""

    engine: AsyncEngine
    tenant_id: str
    task_id: str
    worker_id: str
    poll: bool

    async def _stop(self, owner, denied):
        async with scheduler_session(self.engine, self.tenant_id) as db, db.begin():
            await TaskService(db).resolve_claim(
                self.task_id, self.worker_id, poll=self.poll, previous=owner.worker_instance_id, denied=denied,
            )

    async def _restore(self, owner, identities, policy):
        if not owner.initiator_user_id or not (
                owner.operation_source in {s.value for s in OperationSource}
                or owner.is_legacy and owner.operation_source is None):
            raise MissingIdentity
        principal = await identities.resolve(tenant_id=self.tenant_id, user_id=owner.initiator_user_id)
        if (principal.membership.tenant_id != self.tenant_id or
                principal.user.user_id != owner.initiator_user_id):
            raise InvalidMembership
        access = TenantAccess(principal, self.engine, policy=policy, identity_provider=identities,
                              execution=(self.task_id, self.worker_id))
        async with access.session() as db:
            await require_task_access(db, owner.project_id, task_id=self.task_id)
            if not await _execution_target(db, self.task_id):
                raise InvalidMembership
            if owner.target_type == "chapter_idea" and (
                not owner.project_id or not owner.target_id or await db.scalar(select(Chapter.id).where(Chapter.id == owner.target_id))
            ):
                raise InvalidMembership
        return access

    async def recover(self, identities: IdentityProvider, policy: PermissionPolicy, timeout: int):
        """恢复原用户及租户。明确拒绝不复活，暂时故障按原期限留队重查。"""
        async with scheduler_session(self.engine, self.tenant_id) as db, db.begin():
            owner = await TaskService(db).reserve_claim(self.task_id, self.worker_id, poll=self.poll)
        if owner is None:
            return None
        try:
            access = await self._restore(owner, identities, policy)
            async with access.session() as db, db.begin():
                if self.poll:
                    taken = await TaskService(db).claim_poll(self.task_id, self.worker_id, owner.worker_instance_id)
                    return access if taken else None
                if await TaskService(db).claim(self.task_id, worker_id=self.worker_id, timeout_seconds=timeout,
                                               reserved=True):
                    return access
        except (MissingIdentity, InvalidMembership, UnknownUser, HTTPException):
            await self._stop(owner, True)
            return None
        except (IdentityUnavailable, PermissionUnavailable):
            pass
        except BaseException:
            await self._stop(owner, False)
            raise
        await self._stop(owner, False)
        return None

    async def recheck_wait(self, identities, policy):
        """无活动执行者的待答项只检查归属；答复已经生效时不再处置。"""
        waiting = (
            Task.id == self.task_id, Task.status == "running", Task.worker_instance_id.is_(None),
            Task.stage.in_((AWAITING_SOURCE, AWAITING_STORYBOARD_ANSWER)),
        )
        async with scheduler_session(self.engine, self.tenant_id) as db:
            owner = (await db.execute(select(
                Task.initiator_user_id, Task.project_id, Task.operation_source, Task.target_type,
                Task.target_id, Task.event_cursor, Task.is_legacy,
            ).where(*waiting))).one_or_none()
        if owner is None:
            return
        try:
            await self._restore(owner, identities, policy)
        except (IdentityUnavailable, PermissionUnavailable):
            return
        except (MissingIdentity, InvalidMembership, UnknownUser, HTTPException):
            async with scheduler_session(self.engine, self.tenant_id) as db, db.begin():
                row = await db.scalar(select(Task).where(
                    *waiting, Task.event_cursor == owner.event_cursor,
                ).with_for_update())
                if row:
                    await TaskService(db).finish(row.id, error_code="task_access_denied",
                                                 error="任务执行资格已失效")


async def recheck_waiting(worker, after):
    """每轮顺序检查一个无租期的待答项，避免长期等待阻塞新工作。"""
    async with worker.sessions() as db:
        engine = db.bind
        stmt = select(Task.id, Task.tenant_id).where(
            Task.tenant_id.is_not(None), Task.worker_instance_id.is_(None), Task.status == "running",
            Task.stage.in_((AWAITING_SOURCE, AWAITING_STORYBOARD_ANSWER)),
        ).order_by(Task.id).limit(1)
        if after:
            stmt = stmt.where(Task.id > after)
        candidate = (await db.execute(stmt)).one_or_none()
    if candidate:
        claim = TaskClaim(engine, candidate.tenant_id, candidate.id, worker.worker_id, False)
        await claim.recheck_wait(worker.identity_provider, worker.policy)
        return candidate.id
    return None
