"""从请求入口绑定主体和策略，复用现有数据库装配与事务约定。"""

from collections.abc import AsyncGenerator

from fastapi import Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from app.api.identity import current_principal, get_identity_provider
from app.api.permissions import get_permission_policy
from app.core import storage
from app.core.identity import IdentityProvider, Principal
from app.core.permissions import PermissionPolicy, PermissionUnavailable
from app.core.tenant_access import TenantAccess, TenantAsyncSession
from app.dependencies import get_db


async def get_tenant_db(
    principal: Principal = Depends(current_principal),
    policy: PermissionPolicy = Depends(get_permission_policy),
    identities: IdentityProvider = Depends(get_identity_provider),
    source: AsyncEngine | AsyncSession = Depends(get_db, scope="function"),
) -> AsyncGenerator[TenantAsyncSession, None]:
    """共用同一已核实的业务事务，或从部署引擎、外部事务的绑定创建受限会话。"""
    try:
        if isinstance(source, TenantAsyncSession):
            if source.access.principal != principal or source.access.policy is not policy:
                raise PermissionUnavailable
            yield source
            return
        engine = source.bind if isinstance(source, AsyncSession) else source
        access = TenantAccess(principal, engine, storage.storage_backend, policy, identity_provider=identities)
        async with access.session() as db:
            yield db
            await db.commit()
    except PermissionUnavailable as exc:
        raise HTTPException(503, "暂时无法核实权限") from exc
