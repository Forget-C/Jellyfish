"""审批扫描仅取得调度线索，消费前按原成员重建受限事务。"""

import logging

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError

from app.core.identity import IdentityUnavailable, InvalidMembership, MissingIdentity, UnknownUser
from app.core.permissions import PermissionUnavailable
from app.core.tenant_access import TenantAccess, TenantAsyncSession
from app.models.approval import ApprovalRequest, ApprovalSubject
from app.services.generation_canvas.store import CanvasStore
from app.services.studio.project_access import require_project
from app.services.task_claim import scheduler_session

logger = logging.getLogger(__name__)


async def recover_approval(sessions, tenant_id, user_id, identities, policy):
    """失效成员不接续。身份服务异常交给轮询重试，不把后台账号作为发起人。"""
    if not tenant_id or not user_id:
        return None
    if identities is None:
        access = sessions.kw.get('access')
        if not access:
            raise MissingIdentity
        principal = access.principal
    else:
        try:
            principal = await identities.resolve(tenant_id=tenant_id, user_id=user_id)
        except (MissingIdentity, InvalidMembership, UnknownUser):
            return None
        access = TenantAccess(principal, sessions.kw['bind'], policy=policy, identity_provider=identities)
    if principal.membership.tenant_id != tenant_id or principal.user.user_id != user_id:
        return None
    return access


async def advance_due_approvals(sessions, model, advance, now, limit, identities, policy):
    """每条到期线索只允许在所属租户内重读快照和原决定。"""
    async with sessions() as db:
        rows = list(await db.execute(select(
            model.request_id, model.canvas_id, model.project_id,
            ApprovalSubject.tenant_id, ApprovalRequest.initiator_user_id,
        ).join(ApprovalRequest, model.request_id == ApprovalRequest.id)
         .join(ApprovalSubject, ApprovalRequest.subject_id == ApprovalSubject.id)
         .where(model.next_scan_at <= now, ApprovalSubject.tenant_id.is_not(None))
         .order_by(model.next_scan_at, model.request_id).limit(limit)))
    for request_id, canvas_id, project_id, tenant_id, user_id in rows:
        try:
            access = await recover_approval(sessions, tenant_id, user_id, identities, policy)
            # 失效成员只允许结束原待执行事项，不得借用 Worker 的用户身份。
            session = access.session() if access else scheduler_session(sessions.kw['bind'], tenant_id)
            async with session as db, db.begin():
                await advance(db, request_id, canvas_id, project_id, now, denied=access is None)
        except (IdentityUnavailable, PermissionUnavailable):
            continue
        except SQLAlchemyError as error:
            logger.warning('Canvas approval %s will retry: %s', request_id, type(error).__name__)


async def authorized_canvas(db: TenantAsyncSession, project_id, canvas_id, action):
    """目标归属和当前操作权限独立于历史批准。"""
    try:
        canvas = await CanvasStore(db, project_id).get(canvas_id, lock=True)
        if project_id:
            await require_project(db, project_id, action)
    except HTTPException as error:
        if error.status_code not in (403, 404):
            raise
        return None
    return canvas
