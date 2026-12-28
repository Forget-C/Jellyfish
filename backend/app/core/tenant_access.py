"""用可信主体将业务会话工厂和存储限定在同一租户。"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Protocol

from sqlalchemy import Column, Table, TextClause, and_, event, inspect, literal, true
from sqlalchemy.exc import IntegrityError
from sqlalchemy.sql import visitors
from sqlalchemy.sql.elements import ColumnClause
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker
from sqlalchemy.orm import ORMExecuteState, Session, with_loader_criteria

from app.core.contracts.storage import StorageBackend
from app.core.db import Base, engine
from app.core.tenant_cascade import guard_delete, portrait_protection
from app.core.tenant_models import loader_criterion, tenant_criterion
from app.core.identity import IdentityProvider, InvalidMembership, MissingIdentity, Principal
from app.core.permissions import PermissionPolicy, PermissionUnavailable
from app.core.storage import storage_backend
from app.core.tenant_storage import TenantStorageBackend
from app.core.tenant_writes import prepare_write, task_identity_column, validate_links


class DataAccess(Protocol):
    """一次操作共用一个 session() 结果。延迟及并行工作各自重开。"""

    @property
    def storage(self) -> StorageBackend:
        """同范围存储。"""

    def session(self) -> AsyncSession:
        """创建独立短事务会话，提交及回滚由调用者控制。"""


class TenantAsyncSession(AsyncSession):
    """服务可从当前会话取得受限存储和后续短事务工厂。"""

    def __init__(self, access: TenantAccess, bind: AsyncEngine, *, autoflush=False, expire_on_commit=False):
        super().__init__(
            bind=bind, sync_session_class=TenantSession, tenant_id=access.principal.membership.tenant_id,
            autoflush=autoflush, expire_on_commit=expire_on_commit,
        )
        self._access = access

    @property
    def access(self) -> TenantAccess:
        """仅共享不可变范围，不能并行共享活动事务。"""
        return self._access

    async def blocked_portrait_files(self, ids: set[str]) -> set[str]:
        """仅判定本租户原件是否存在无法归属本域的人物图片引用，不返回引用方数据。"""
        if not ids:
            return set()
        keys = tuple(ids)
        if any(not isinstance(key, str) for key in keys):
            raise ValueError("文件标识必须是字符串")
        connection = await super().connection()
        query = portrait_protection(Base.metadata.tables, self.sync_session.tenant_id, keys, connection.dialect.name)
        return set(await connection.scalars(query))

    async def connection(self, *args, **kwargs):
        """业务会话不得取出可执行未限定 SQL 的连接。"""
        raise ValueError("受限会话只接受 ORM 语句")

    async def run_sync(self, fn, *args, **kwargs):
        """同步回调可取出底层连接，仅供独立初始化等入口。"""
        raise ValueError("受限会话不接受同步回调")


class TenantSession(Session):
    """只在构造时绑定主体，不以可变的 Session.info 或连接池状态选租户。"""

    def __init__(self, *, tenant_id: str, **kwargs):
        super().__init__(**kwargs)
        if not tenant_id or not tenant_id.strip():
            raise ValueError("缺少租户范围")
        self._tenant_id = tenant_id

    def _reject_legacy_batch(self, *args, **kwargs):
        raise ValueError("受限会话不支持跳过刷新的旧批量接口")

    bulk_save_objects = bulk_insert_mappings = bulk_update_mappings = _reject_legacy_batch

    def merge(self, instance, *, load=True, options=None):
        """merge 可复制整个脱离会话的对象图。受限会话只接受自身已加载的对象。"""
        if inspect(instance).session is not self:
            raise ValueError("对象必须在当前会话内重新加载")
        return super().merge(instance, load=load, options=options)

    @property
    def tenant_id(self) -> str:
        """当前会话的固定逻辑范围。"""
        return self._tenant_id


def _require_mapped_tables(statement, target=None) -> None:
    """拒绝把裸表混入 ORM。关联预取及批量同步会附带同表的原始主键列。"""
    tables = set()
    mapped = {target.name} if target is not None else set()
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


def _check_assignments(statement, table):
    """SQLAlchemy 2 的批量更新不走 flush。仅允许显式列赋值，不批量改属或挂接引用。"""
    # pylint: disable=protected-access
    if not statement._values:
        raise ValueError("必须显式指定更新列")
    for column, value in statement._values.items():
        if not isinstance(column, Column) or table.corresponding_column(column) is None:
            raise ValueError("仅允许更新当前模型")
        if column.primary_key or column.key == "tenant_id" or column.foreign_keys or task_identity_column(column):
            if not isinstance(value, Column) or not value.shares_lineage(column):
                raise ValueError("不能批量修改标识或关联")


@event.listens_for(TenantSession, "do_orm_execute")
def _scope_queries(state: ORMExecuteState) -> None:
    # Core 的 exists().where() 外层没有 ORM 编译上下文。文件仓储等用
    # select(Model.id).where(...).exists()，不能将未受保护的原生 SQL 送入业务会话。
    if not state.is_orm_statement or state.is_from_statement:
        raise ValueError("受限会话只接受 ORM 语句")
    if state.is_update or state.is_delete:
        if state.bind_mapper is None or not issubclass(state.bind_mapper.class_, Base):
            raise ValueError("变更必须使用已声明的模型")
        _require_mapped_tables(state.statement, state.bind_mapper.local_table)
        if state.parameters or "dml_strategy" in state.execution_options:
            raise ValueError("批量变更必须通过映射语句显式给出条件和赋值")
        if state.is_update:
            _check_assignments(state.statement, state.bind_mapper.local_table)
        else:
            condition = state.statement.whereclause
            locked = guard_delete(state.session, state.bind_mapper.class_, condition if condition is not None else true())
            state.statement = state.statement.where(locked)
    elif not state.is_select:
        raise ValueError("新增对象须通过会话刷新核实归属")
    else:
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
    for obj in session.deleted:
        state = inspect(obj)
        condition = and_(*(getattr(type(obj), col.key) == value
                           for col, value in zip(state.mapper.primary_key, state.identity)))
        guard_delete(session, type(obj), condition)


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
    policy: PermissionPolicy | None = None
    execution: tuple[str, str] | None = None
    identity_provider: IdentityProvider | None = None

    async def verify_member(self) -> None:
        """延迟工作按原绑定重核，资格变化后不能沿用旧会话或改用其他成员。"""
        if self.identity_provider is None:
            raise MissingIdentity
        current = await self.identity_provider.resolve(
            tenant_id=self.principal.membership.tenant_id, user_id=self.principal.user.user_id,
        )
        if current.user.user_id != self.principal.user.user_id or current.membership != self.principal.membership:
            raise InvalidMembership

    @property
    def storage(self) -> TenantStorageBackend:
        """同一成员对应的受限文件范围。"""
        return TenantStorageBackend(self._storage, self.principal.membership)

    def sessions(self) -> async_sessionmaker[TenantAsyncSession]:
        """为延迟工作和并行分支保留同一范围及原有 begin() 事务接口。"""
        return async_sessionmaker(self._engine, class_=TenantAsyncSession, access=self,
                                  autoflush=False, expire_on_commit=False)

    def session(self) -> TenantAsyncSession:
        """与现有业务使用相同的手动刷新和事务约定。"""
        return TenantAsyncSession(self, self._engine)


def request_initiator(db: AsyncSession) -> str:
    """回执和任务必须来自可信的业务会话，缺少主体时不能写入或认领。"""
    if not isinstance(db, TenantAsyncSession):
        raise PermissionUnavailable
    return db.access.principal.user.user_id


async def flush_request(db: AsyncSession, request, conflict: Exception) -> None:
    """不同父级的请求可同时通过查重。仅转换请求唯一键冲突，整笔业务写入交由调用方回滚。"""
    db.add(request)
    try:
        await db.flush()
    except IntegrityError as error:
        detail = str(error.orig)
        table = request.__tablename__
        if ("uq_file_project_request" in detail or "uq_chapter_save_request" in detail or "uq_directing_request" in detail
                or "uq_plan_delivery_request" in detail
                or f"UNIQUE constraint failed: {table}.tenant_id, {table}.request_id" in detail):
            raise conflict from error
        raise
