"""用可信主体将业务会话工厂和存储限定在同一租户。"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Protocol

from sqlalchemy import Column, Table, TextClause, event, inspect, literal
from sqlalchemy.exc import IntegrityError
from sqlalchemy.sql import visitors
from sqlalchemy.sql.elements import ColumnClause
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession
from sqlalchemy.orm import ORMExecuteState, Session, with_loader_criteria

from app.core.contracts.storage import StorageBackend
from app.core.db import Base, engine
from app.core.tenant_models import loader_criterion, tenant_criterion
from app.core.identity import Principal
from app.core.storage import storage_backend
from app.core.tenant_storage import TenantStorageBackend
from app.core.tenant_writes import prepare_write, validate_links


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
    def access(self) -> TenantAccess:
        """仅共享不可变范围，不能并行共享活动事务。"""
        return self._access


class TenantSession(Session):
    """只在构造时绑定主体，不以可变的 Session.info 或连接池状态选租户。"""

    def __init__(self, *, principal: Principal, **kwargs):
        super().__init__(**kwargs)
        self._principal = principal

    def merge(self, instance, *, load=True, options=None):
        """merge 可复制整个脱离会话的对象图。受限会话只接受自身已加载的对象。"""
        if inspect(instance).session is not self:
            raise ValueError("对象必须在当前会话内重新加载")
        return super().merge(instance, load=load, options=options)

    @property
    def tenant_id(self) -> str:
        """当前会话的固定逻辑范围。"""
        return self._principal.membership.tenant_id


def _require_mapped_tables(statement) -> None:
    """拒绝把裸表混入 ORM。关联预取及批量同步会附带同表的原始主键列。"""
    tables = set()
    mapped = set()
    for node in visitors.iterate(statement):
        if isinstance(node, TextClause) or (isinstance(node, ColumnClause) and node.is_literal and node.name != "*"):
            raise ValueError("查询必须使用映射字段")
        if isinstance(node, (Column, Table)):
            if isinstance(node, Table):
                tables.add(node.name)
            mapper = inspect(node.entity_namespace, raiseerr=False)
            if mapper is not None and hasattr(mapper, "mapper"):
                model = mapper.mapper.class_
                if not issubclass(model, Base):
                    raise ValueError("查询必须使用已声明的模型")
                mapped.add(model.__table__.name)
    if tables - mapped:
        raise ValueError(f"未映射的查询表 {sorted(tables - mapped)}")


@event.listens_for(TenantSession, "do_orm_execute")
def _scope_queries(state: ORMExecuteState) -> None:
    # Core 的 exists().where() 外层没有 ORM 编译上下文。文件仓储等用
    # select(Model.id).where(...).exists()，不能将未受保护的原生 SQL 送入业务会话。
    if not state.is_orm_statement or state.is_from_statement:
        raise ValueError("受限会话只接受 ORM 语句")
    if state.is_select:
        _require_mapped_tables(state.statement)
        if state.is_column_load:
            # refresh 和过期属性重载不应用 with_loader_criteria。
            state.statement = state.statement.where(tenant_criterion(state.bind_mapper.class_, state.session.tenant_id))
            return
        tenant_id = literal(state.session.tenant_id)
        binary_id = literal(state.session.tenant_id.encode())
        state.statement = state.statement.options(with_loader_criteria(
            Base, lambda cls: loader_criterion(cls, tenant_id, binary_id),
            include_aliases=True,
        ))


@event.listens_for(TenantSession, "before_attach")
def _reject_detached(_session: TenantSession, obj) -> None:
    # add() 可使后续 get() 直接命中缓存，跨会话传稳定 ID 并重新读取。
    if inspect(obj).detached:
        raise ValueError("对象必须在当前会话内重新加载")


@event.listens_for(TenantSession, "before_flush")
def _scope_writes(session: TenantSession, _context, _instances) -> None:
    for obj in session.new | session.dirty | session.deleted:
        prepare_write(session, obj)


@event.listens_for(TenantSession, "after_flush")
def _check_references(session: TenantSession, context) -> None:
    cache = {}
    for state, (deleted, unchanged) in context.states.items():
        if not deleted and not unchanged:
            validate_links(session, state.object, cache)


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


def request_initiator(db: AsyncSession) -> str | None:
    """保存及制作回执的原用户。过渡期未接入的会话不能认领已有用户的请求。"""
    if isinstance(db, TenantAsyncSession):
        return db.access.principal.user.user_id
    return None


async def flush_request(db: AsyncSession, request, conflict: Exception) -> None:
    """不同父级的请求可同时通过查重。仅转换请求唯一键冲突，整笔业务写入交由调用方回滚。"""
    db.add(request)
    try:
        await db.flush()
    except IntegrityError as error:
        detail = str(error.orig)
        table = request.__tablename__
        if ("uq_chapter_save_request" in detail or "uq_directing_request" in detail
                or f"UNIQUE constraint failed: {table}.tenant_id, {table}.request_id" in detail):
            raise conflict from error
        raise
