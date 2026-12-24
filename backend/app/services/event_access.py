"""事件流只保留原访问范围，不把游标或既有连接视作读取许可。"""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import HTTPException

from app.core.identity import IdentityUnavailable, InvalidMembership, MissingIdentity, UnknownUser
from app.core.permissions import PermissionUnavailable
from app.core.tenant_access import TenantAccess, TenantAsyncSession
from app.services.studio.project_access import require_project


@asynccontextmanager
async def event_reader(access: TenantAccess, *, project_id: str | None = None) -> AsyncIterator[TenantAsyncSession]:
    """每次打开短事务前重核原用户的成员资格，目标权限由各业务分页查询核对。"""
    try:
        await access.verify_member()
    except (InvalidMembership, MissingIdentity, UnknownUser) as exc:
        raise HTTPException(403, "事件读取资格已失效") from exc
    except IdentityUnavailable as exc:
        raise HTTPException(503, "暂时无法核实事件读取资格") from exc
    async with access.session() as db:
        if project_id:
            await require_project(db, project_id, "read")
        yield db


async def guarded_events(frames: AsyncIterator[str]) -> AsyncIterator[str]:
    """响应头发出后以无业务数据的 SSE 注释通知停止续读。暂不可核实时允许断线重连。"""
    try:
        async for frame in frames:
            yield frame
    except HTTPException as exc:
        if exc.status_code in (401, 403, 404):
            yield ": access-denied\n\n"
        elif exc.status_code != 503:
            raise
    except PermissionUnavailable:
        return
