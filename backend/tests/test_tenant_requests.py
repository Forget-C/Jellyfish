"""复用正式章节和制作服务，在独立事务核实请求号及回执。"""
import asyncio
from contextlib import asynccontextmanager
from dataclasses import replace
from uuid import uuid4

import pytest
from fastapi import HTTPException

from app.core.identity import Principal, UserIdentity
from app.core.permissions import ProjectPermissionPolicy, ProjectAccess
from app.schemas.studio.projects import ChapterCreate
from app.services.chapters import history
from tests.test_tenant_access import engine, project, shared


class Operator(ProjectPermissionPolicy):
    async def access_for(self, principal, project_id):
        return ProjectAccess.OPERATE


@asynccontextmanager
async def operators(engine):
    async with shared(engine) as tenants:
        yield tuple(replace(access, policy=Operator()) for access in tenants)


def colleague(access):
    return replace(access, principal=Principal(
        user=UserIdentity(user_id="other", display_name="Other"), membership=access.principal.membership,
    ))


async def draft(access, request_id):
    async with access.session() as db:
        parent = project()
        db.add(parent)
        await db.commit()
        return ChapterCreate(id=uuid4().hex, project_id=parent.id, index=1, title="原章",
                             raw_text="兄弟在店中交谈", request_id=request_id)


async def save(access, body):
    async with access.session() as db, db.begin():
        return await history.create(db, body)


async def test_chapter_request_scope(engine):
    async with operators(engine) as tenants:
        request_id = uuid4().hex
        bodies = [await draft(access, request_id) for access in tenants]
        for access, body in zip(tenants, bodies):
            original = await save(access, body)
            assert original.id == body.id
            assert await save(access, body) == original
            with pytest.raises(HTTPException) as conflict:
                await save(access, body.model_copy(update={"title": "新章"}))
            assert conflict.value.status_code == 409
            with pytest.raises(HTTPException) as collision:
                await save(colleague(access), body)
            assert collision.value.status_code == 409
            async with colleague(access).session() as db:
                with pytest.raises(HTTPException) as denied:
                    await history.receipt(db, body.id, request_id)
            assert denied.value.status_code == 404
            async with access.session() as db:
                assert await history.receipt(db, body.id, request_id) == original
                assert len(await history.records(db, body.id)) == 1


async def production_inputs(access):
    from app.models.llm import Model, Provider
    from app.services.directing.production import ProductionService
    from tests.directing.samples import design_sample, plan_sample
    from tests.directing.test_store import frozen

    body = await draft(access, uuid4().hex)
    await save(access, body)
    async with access.session() as db, db.begin():
        key = uuid4().hex
        db.add(Provider(id=key, provider_key="openai", name=key, base_url="https://example.invalid/v1", api_key="test"))
        await db.flush()
        db.add(Model(id=key, category="video", name="sora-test", provider_id=key, params={}))
        await db.flush()
        service = ProductionService(db, body.project_id)
        sequence = await service.create_sequence(chapter_id=body.id, title="店内", position=0)
        design = await frozen(service, sequence.id, "design", design_sample())
        data = plan_sample(design.id)
        for unit in data["units"]:
            unit["model_id"] = key
        plan = await frozen(service, sequence.id, "plan", data)
        return body.project_id, sequence.id, plan.id


async def compile_prompt(access, inputs, request_id, unit="u2"):
    from app.services.directing.production import ProductionService

    project_id, sequence, plan = inputs
    async with access.session() as db, db.begin():
        service = ProductionService(db, project_id)
        return (await service.compile_unit(sequence, plan, unit, request_id=request_id)).id


async def test_production_request_scope(engine):
    async with operators(engine) as tenants:
        request_id = uuid4().hex
        for access in tenants:
            inputs = await production_inputs(access)
            prompt = await compile_prompt(access, inputs, request_id)
            assert await compile_prompt(access, inputs, request_id) == prompt
            with pytest.raises(ValueError, match="不能复用"):
                await compile_prompt(colleague(access), inputs, request_id)
            with pytest.raises(ValueError, match="不能复用"):
                await compile_prompt(access, inputs, request_id, "u1")


async def approve(access, inputs, prompt):
    from app.core.contracts.directing.common import ROLES
    from app.services.directing.production import ProductionService
    from tests.directing.test_store import frozen

    parent, sequence, plan = inputs
    async with access.session() as db, db.begin():
        service = ProductionService(db, parent)
        review = await frozen(service, sequence, "review", {
            "mode": "formal", "roles": list(ROLES), "context": {},
            "occurrences": [{"id": "o1", "prompt_revision_id": prompt, "plan_revision_id": plan,
                             "unit_id": "u2", "coverage_item_id": "c3", "shot_id": "s2", "local_number": 1}],
            "rows": [{"role": role, "occurrence_id": "o1", "verdict": "pass",
                      "rationale": "离线用例检查通过", "findings": []} for role in ROLES],
        })
        return review.id


async def shoot(access, inputs, prompt, review, request_id):
    from app.services.directing.production import ProductionService

    async with access.session() as db, db.begin():
        service = ProductionService(db, inputs[0])
        task = await service.shoot(inputs[1], prompt_id=prompt, review_id=review, request_id=request_id)
        return task.id


async def test_mysql_rollback_before_receipt_and_concurrent_retry(engine):
    from sqlalchemy.exc import DBAPIError
    from app.services.directing.production import ProductionService
    from app.services.task_queries import TaskQueries

    if engine.name != "mysql":
        pytest.skip("专用 MySQL 空库注入写入故障")

    @asynccontextmanager
    async def fail_insert(table):
        trigger = "fail_" + uuid4().hex
        request = uuid4().hex
        async with engine.begin() as conn:
            await conn.exec_driver_sql(f"""CREATE TRIGGER {trigger} BEFORE INSERT ON {table}
                FOR EACH ROW BEGIN IF NEW.request_id = '{request}' THEN
                SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='receipt unavailable'; END IF; END""")
            try:
                with pytest.raises(DBAPIError, match="receipt unavailable"):
                    yield request
            finally:
                await conn.exec_driver_sql(f"DROP TRIGGER {trigger}")

    async with operators(engine) as (first, second):
        async with fail_insert("chapter_save_receipts") as request:
            body = await draft(first, request)
            await save(first, body)
        async with first.session() as db:
            assert await history.receipt(db, body.id, request) is None
            assert await history.records(db, body.id) == []
        other = await draft(second, request)
        async with first.session() as db, db.begin():
            result = await history.create(db, body)
            assert (await asyncio.wait_for(save(second, other), 4)).id == other.id
        assert await asyncio.gather(save(first, body), save(first, body)) == [result, result]

        inputs = await production_inputs(first)
        async with fail_insert("directing_actions") as compile_id:
            await compile_prompt(first, inputs, compile_id)
        async with first.session() as db:
            assert (await ProductionService(db, inputs[0]).workspace(inputs[1])).prompts == []
        prompt, retry = await asyncio.gather(*(compile_prompt(first, inputs, compile_id) for _ in range(2)))
        assert prompt == retry
        review = await approve(first, inputs, prompt)
        async with fail_insert("directing_actions") as shoot_id:
            await shoot(first, inputs, prompt, review, shoot_id)
        async with first.session() as db:
            state = await ProductionService(db, inputs[0]).workspace(inputs[1])
            assert [item.id for item in state.prompts] == [prompt]
            assert state.task_ids == []
        task, retry = await asyncio.gather(*(shoot(first, inputs, prompt, review, shoot_id) for _ in range(2)))
        assert task == retry
        with pytest.raises(ValueError, match="不能复用"):
            await shoot(colleague(first), inputs, prompt, review, shoot_id)
        async with first.session() as db:
            assert (await ProductionService(db, inputs[0]).workspace(inputs[1])).task_ids == [task]
            _, cursor = await TaskQueries(db).event_head(task)
            assert cursor == 1


async def test_mysql_same_number_on_different_parents(engine):
    from sqlalchemy import text
    from sqlalchemy.ext.asyncio import create_async_engine
    from app.services.directing.production import ProductionService

    if engine.name != "mysql":
        pytest.skip("专用 MySQL 并发事务")

    # 两个不同的父级不共锁。暂停先到请求的回执插入，另一请求抢先提交。
    async def race(table, column, first_id, slow, fast):
        gate = "s02d_" + uuid4().hex
        async with engine.connect() as monitor:
            await monitor.exec_driver_sql(f"""CREATE TRIGGER {gate} BEFORE INSERT ON {table}
                FOR EACH ROW BEGIN IF NEW.{column} = '{first_id}' THEN
                DO GET_LOCK('{gate}', 10); DO RELEASE_LOCK('{gate}'); END IF; END""")
            await monitor.scalar(text(f"SELECT GET_LOCK('{gate}', 1)"))
            contender = asyncio.create_task(slow)
            try:
                async with asyncio.timeout(5):
                    while not await monitor.scalar(text(f"""SELECT COUNT(*) FROM performance_schema.metadata_locks
                        WHERE object_name='{gate}' AND lock_status='PENDING'""")):
                        if contender.done():
                            pytest.fail(str(contender.result()))
                        await asyncio.sleep(.01)
                    await fast
            finally:
                await monitor.scalar(text(f"SELECT RELEASE_LOCK('{gate}')"))
                await monitor.exec_driver_sql(f"DROP TRIGGER {gate}")
            await contender

    engine = create_async_engine(engine.url, isolation_level="READ COMMITTED")
    async with operators(engine) as (access, _):
        key = uuid4().hex
        left, right = await draft(access, key), await draft(access, key)
        with pytest.raises(HTTPException) as error:
            await race("chapter_save_receipts", "chapter_id", right.id,
                       save(colleague(access), right), save(access, left))
        assert error.value.status_code == 409
        async with access.session() as db:
            assert await history.records(db, right.id) == []
            assert (await history.receipt(db, left.id, key)).id == left.id
        first, second = await production_inputs(access), await production_inputs(access)
        with pytest.raises(ValueError, match="不能复用"):
            await race("directing_actions", "sequence_id", second[1],
                       compile_prompt(colleague(access), second, key), compile_prompt(access, first, key))
        async with access.session() as db:
            assert (await ProductionService(db, second[0]).workspace(second[1])).prompts == []


async def test_unbound_chapter_request_cannot_reuse_or_create_receipts(engine):
    """旧调用未绑定主体时，不能从正式服务写入或冒领空发起人回执。"""
    from sqlalchemy.ext.asyncio import AsyncSession
    from app.core.permissions import PermissionUnavailable

    async with operators(engine) as (owner, _):
        body = await draft(owner, uuid4().hex)
        with pytest.raises(PermissionUnavailable):
            await save(replace(owner, policy=None), body)
        async with AsyncSession(engine) as db:
            with pytest.raises(PermissionUnavailable):
                await history.create(db, body)
            await db.rollback()
        assert (await save(owner, body)).id == body.id
