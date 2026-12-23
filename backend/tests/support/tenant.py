"""隔离引擎上的正式单用户业务会话，程序入口与服务契约回归共用。"""

from app.api.identity import get_identity_provider
from app.api.permissions import get_permission_policy
from app.core import storage
from app.core.tenant_access import TenantAccess


async def business_sessions(engine):
    """每次测试显式选择隔离引擎，保留正式授权和当前测试存储。"""
    identities = get_identity_provider()
    return TenantAccess(await identities.current(), engine, storage.storage_backend, get_permission_policy(),
                        identity_provider=identities).sessions()
