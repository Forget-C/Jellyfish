"""通过项目路由共用的 CRUD 服务验证同库独立会话。"""

import asyncio
import os
from contextlib import asynccontextmanager
from uuid import uuid4

import pytest
from fastapi import HTTPException
from sqlalchemy.ext.asyncio import create_async_engine

from app.core.db import Base
from app.core.identity import Principal, TenantMembership, UserIdentity
from app.core.storage import storage_backend
from app.core.tenant_access import TenantAccess
from app.models.studio import Project
from app.models.types import ProjectStyle
from app.services.common import create_and_refresh, get_or_404
from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url, require_separate_mysql_database


def access(engine, tenant):
    principal = Principal(
        user=UserIdentity(user_id="same", display_name="Same"),
        membership=TenantMembership(tenant_id=tenant, is_tenant_admin=True),
    )
    return TenantAccess(principal, engine, storage_backend)


def project():
    return Project(id=uuid4().hex, name="项目", style=ProjectStyle.real_people_city)


async def read(db, key):
    return await get_or_404(db, Project, key, detail="Project not found")


async def missing(db, key):
    with pytest.raises(HTTPException) as exc:
        await read(db, key)
    assert exc.value.status_code == 404


@pytest.fixture
def engine(tmp_path):
    if os.getenv(TARGET_ENV):
        url = isolated_mysql_url(os.environ[TARGET_ENV])
        require_separate_mysql_database(url, allow_dispatched=True)
    else:
        url = f"sqlite+aiosqlite:///{tmp_path}/shared.db"
    options = {"isolation_level": "READ COMMITTED"} if os.getenv(TARGET_ENV) else {}
    return create_async_engine(url, pool_size=2, max_overflow=0, **options)


@asynccontextmanager
async def shared(engine):
    try:
        if engine.name == "sqlite":
            async with engine.begin() as connection:
                await connection.run_sync(Base.metadata.create_all)
        yield access(engine, "Tenant"), access(engine, "tenant")
    finally:
        await engine.dispose()


async def test_project_service_uses_exact_tenant_across_transactions(engine):
    async with shared(engine) as (a, b):
        first, second = project(), project()
        async with a.session() as db:
            await create_and_refresh(db, first)
            await db.commit()
            assert await read(db, first.id) is first
            follow_up = db.access
        async with b.session() as db:
            await missing(db, first.id)
            await create_and_refresh(db, second)
            await db.commit()
            assert (await read(db, second.id)).tenant_id == "tenant"
        async with follow_up.session() as db:
            loaded = await read(db, first.id)
            assert loaded.tenant_id == "Tenant"
            await missing(db, second.id)
            extra = project()
            key = extra.id
            await create_and_refresh(db, extra)
            loaded.name = "未提交"
            await db.flush()
            await db.rollback()
            await missing(db, key)
            await missing(db, second.id)
            assert (await read(db, first.id)).name == "项目"


async def test_detached_project_cannot_enter_another_identity_map(engine):
    async with shared(engine) as (a, b):
        async with a.session() as db:
            first = await create_and_refresh(db, project())
            await db.commit()
        async with b.session() as db:
            with pytest.raises(ValueError):
                db.add(first)
            await missing(db, first.id)
        async with a.session() as db:
            loaded = await read(db, first.id)
            loaded.tenant_id = "tenant"
            with pytest.raises(ValueError):
                await db.commit()
            await db.rollback()
            assert (await read(db, first.id)).tenant_id == "Tenant"


async def test_parallel_and_delayed_work_share_only_scope(engine):
    async with shared(engine) as (a, b):
        async with a.session() as db:
            first = await create_and_refresh(db, project())
            await db.commit()
        async with b.session() as db:
            second = await create_and_refresh(db, project())
            await db.commit()

        async def check(factory, own, other):
            async with factory.session() as db:
                await missing(db, other)
                return await read(db, own)

        left, right, foreign = await asyncio.gather(
            check(a, first.id, second.id), check(a, first.id, second.id), check(b, second.id, first.id)
        )
        assert left is not right
        assert left.id == right.id == first.id
        assert foreign.id == second.id

        # aiomysql 池绑定原事件循环，线程携带工厂把延迟任务交回原循环。
        loop = asyncio.get_running_loop()

        def delayed(factory):
            work = check(factory, first.id, second.id)
            return asyncio.run_coroutine_threadsafe(work, loop).result(timeout=10)

        assert (await asyncio.to_thread(delayed, a)).id == first.id


async def test_file_access_requires_bound_session(engine):
    from sqlalchemy.ext.asyncio import AsyncSession
    from app.services.studio.file_access import file_condition
    from app.services.studio.files import build_file_service

    async with AsyncSession(engine) as db:
        with pytest.raises(ValueError, match="租户"):
            build_file_service(db)
        with pytest.raises(ValueError, match="租户"):
            await file_condition(db)
