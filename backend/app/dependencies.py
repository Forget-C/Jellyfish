"""HTTP 与 MCP 共享同一个数据库绑定，不提供无范围的业务会话。"""

from sqlalchemy.ext.asyncio import AsyncEngine

from app.core.db import async_session_maker


def get_db() -> AsyncEngine:
    """仅选择应用配置的引擎。业务事务统一由 get_tenant_db 绑定主体后开启。"""
    return async_session_maker.kw["bind"]
