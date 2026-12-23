"""调度只保留领取凭据。按原成员恢复后才打开任务输入及执行会话。"""

from dataclasses import dataclass

from fastapi import HTTPException
from sqlalchemy import LargeBinary, cast, select
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from app.core.contracts.task import OperationSource
from app.core.identity import (
    IdentityProvider, IdentityUnavailable, InvalidMembership, MissingIdentity, UnknownUser,
)
from app.core.permissions import PermissionPolicy, PermissionUnavailable
from app.core.tenant_access import TenantAccess, TenantSession
from app.models.studio import Chapter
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
        if not owner.initiator_user_id or owner.operation_source not in {s.value for s in OperationSource}:
            raise MissingIdentity
        principal = await identities.resolve(tenant_id=self.tenant_id, user_id=owner.initiator_user_id)
        if (principal.membership.tenant_id != self.tenant_id or
                principal.user.user_id != owner.initiator_user_id):
            raise InvalidMembership
        access = TenantAccess(principal, self.engine, policy=policy, execution=(self.task_id, self.worker_id))
        async with access.session() as db:
            await require_task_access(db, owner.project_id, task_id=self.task_id)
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
                Task.target_id, Task.event_cursor,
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
