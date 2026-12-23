"""实验历史、试模及聊天共同使用的会话归属检查。"""

from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import LargeBinary, cast, select

from app.core.tenant_access import TenantAsyncSession
from app.models.experiment_sessions import ExperimentSession


def visible_experiments(db: TenantAsyncSession):
    """租户由受限会话固定。成员标识须区分大小写，避免 MySQL 默认排序规则扩大归属。"""
    principal = db.access.principal
    query = select(ExperimentSession)
    if principal.membership.is_tenant_admin:
        return query
    return query.where(cast(ExperimentSession.owner_user_id, LargeBinary) == principal.user.user_id.encode())


async def require_experiment(db: TenantAsyncSession, session_id: str, kind: str | None = None,
                             *, lock: bool = False) -> ExperimentSession:
    """访问消息或恢复游标前先确认真实会话、创建人和入口类型。"""
    query = visible_experiments(db).where(ExperimentSession.id == session_id)
    session = await db.scalar(query.with_for_update() if lock else query)
    if not session or session.id != session_id or (kind and session.lab_type != kind):
        raise HTTPException(404, "Experiment session not found")
    return session


async def create_experiment(db: TenantAsyncSession, body):
    """以受理时的用户绑定新会话，不接受调用方指定的所有人。"""
    session = ExperimentSession(id=str(uuid4()), lab_type=body.lab_type, title=body.title.strip(),
                                owner_user_id=db.access.principal.user.user_id)
    db.add(session)
    await db.commit()
    await db.refresh(session)
    return session


async def list_experiments(db: TenantAsyncSession, lab_type):
    """按最近更新顺序返回当前用户可见的同类型会话。"""
    query = visible_experiments(db).where(ExperimentSession.lab_type == lab_type)
    return (await db.scalars(query.order_by(ExperimentSession.updated_at.desc()))).all()
