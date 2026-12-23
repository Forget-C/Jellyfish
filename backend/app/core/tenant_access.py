"""用可信主体将业务会话工厂和存储限定在同一租户。"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Protocol

from sqlalchemy import LargeBinary, cast, event, inspect
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession
from sqlalchemy.orm import ORMExecuteState, Session, with_loader_criteria

from app.core.contracts.storage import StorageBackend
from app.core.db import engine
from app.core.identity import Principal
from app.core.storage import storage_backend
from app.core.tenant_storage import TenantStorageBackend
from app.models.studio import Project


class DataAccess(Protocol):
    """一次操作共用一个 session() 结果。延迟及并行工作各自重开。"""

    @property
    def storage(self) -> StorageBackend:
        """同范围存储。"""

    def session(self) -> AsyncSession:
        """创建独立短事务会话，提交及回滚由调用者控制。"""


class TenantAsyncSession(AsyncSession):
    """服务可从当前会话取得受限存储和后续短事务工厂。"""

    def __init__(self, access: TenantAccess, bind: AsyncEngine):
        super().__init__(
            bind=bind, sync_session_class=TenantSession, principal=access.principal,
            autoflush=False, expire_on_commit=False,
        )
        self._access = access

    @property
    def access(self) -> DataAccess:
        """仅共享不可变范围，不能并行共享活动事务。"""
        return self._access


class TenantSession(Session):
    """只在构造时绑定主体，不以可变的 Session.info 或连接池状态选租户。"""

    def __init__(self, *, principal: Principal, **kwargs):
        super().__init__(**kwargs)
        self._principal = principal

    @property
    def tenant_id(self) -> str:
        """当前会话的固定逻辑范围。"""
        return self._principal.membership.tenant_id


@event.listens_for(TenantSession, "do_orm_execute")
def _scope_queries(state: ORMExecuteState) -> None:
    if state.is_select:
        tenant_id = state.session.tenant_id
        # MySQL 常用排序规则忽略大小写和重音，逻辑标识必须精确匹配。
        criterion = (Project.tenant_id == tenant_id) & (cast(Project.tenant_id, LargeBinary) == tenant_id.encode())
        state.statement = state.statement.options(with_loader_criteria(Project, criterion, include_aliases=True))


@event.listens_for(TenantSession, "before_attach")
def _reject_detached(_session: TenantSession, obj) -> None:
    # add() 可使后续 get() 直接命中缓存，跨会话传稳定 ID 并重新读取。
    if isinstance(obj, Project) and inspect(obj).detached:
        raise ValueError("项目必须在当前会话内重新加载")


@event.listens_for(TenantSession, "before_flush")
def _scope_writes(session: TenantSession, _context, _instances) -> None:
    for obj in session.new | session.dirty | session.deleted:
        if isinstance(obj, Project):
            if obj in session.new and obj.tenant_id is None:
                obj.tenant_id = session.tenant_id
            if obj.tenant_id != session.tenant_id:
                raise ValueError("项目不属于当前租户")


@dataclass(frozen=True)
class TenantAccess:
    """由入口按已核实的主体装配。恢复任务时先按持久化的原绑定解析主体。"""

    principal: Principal
    _engine: AsyncEngine = engine
    _storage: StorageBackend = storage_backend

    @property
    def storage(self) -> TenantStorageBackend:
        """同一成员对应的受限文件范围。"""
        return TenantStorageBackend(self._storage, self.principal.membership)

    def session(self) -> TenantAsyncSession:
        """与现有业务使用相同的手动刷新和事务约定。"""
        return TenantAsyncSession(self, self._engine)
