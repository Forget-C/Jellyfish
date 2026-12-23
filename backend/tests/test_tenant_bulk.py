"""从业务受限会话观察批量变更与条件竞争。"""

import asyncio
from uuid import uuid4

import pytest
from sqlalchemy import delete, insert, update

from app.models.generation_canvas import GenerationCanvas
from app.models.studio import Chapter, Project
from app.models.task import Task
from app.services.approval import ApprovalAccess, ApprovalScope, ApprovalService, ApprovalSubmission
from app.services.task_service import TaskService
from tests.test_tenant_access import engine, shared
from tests.test_tenant_queries import seed


async def test_same_predicate_only_updates_and_deletes_own_rows(engine):
    async with shared(engine) as (a, b):
        first, own, _ = await seed(a, 8)
        second, other, _ = await seed(b, 8)
        async with a.session() as db:
            same = Chapter.id.in_([own.id, other.id])
            changed = await db.execute(update(Chapter).where(same).values(title="已修改"))
            assert changed.rowcount == 1
            await db.commit()
            removed = await db.execute(delete(Project).where(Project.id.in_([first.id, second.id])))
            assert removed.rowcount == 1
            await db.commit()
        async with b.session() as db:
            assert (await db.get(Chapter, other.id)).title == '隔离'
            assert (await db.get(Project, second.id)).name == '项目'
        async with a.session() as db:
            assert await db.get(Project, first.id) is None
            assert await db.get(Chapter, own.id) is None


async def test_bulk_changes_cannot_reassign_or_insert_unchecked_rows(engine):
    async with shared(engine) as (a, b):
        first, own, _ = await seed(a, 8)
        second, _, _ = await seed(b, 8)
        async with a.session() as db:
            for statement in (
                update(Project).where(Project.id == first.id).values(tenant_id='tenant'),
                update(Chapter).where(Chapter.id == own.id).values(project_id=second.id),
                insert(Chapter).values(project_id=second.id, index=99, title='违规'),
            ):
                with pytest.raises(ValueError):
                    await db.execute(statement)


async def test_deletion_refuses_inconsistent_cascading_parent(engine):
    async with shared(engine) as (a, b):
        first, _, _ = await seed(a, 8)
        canvas_id = uuid4().hex
        # 仅构造破损旧数据。受限 ORM 正常写入无法制造这种状态。
        async with engine.begin() as conn:
            await conn.execute(GenerationCanvas.__table__.insert().values(
                id=canvas_id, project_id=first.id, tenant_id='tenant', document={}))
        async with a.session() as db:
            with pytest.raises(ValueError):
                await db.execute(delete(Project).where(Project.id == first.id))
            await db.rollback()
            await db.delete(await db.get(Project, first.id))
            with pytest.raises(ValueError):
                await db.flush()
            await db.rollback()
            assert await db.get(Project, first.id)
        async with b.session() as db:
            assert await db.get(GenerationCanvas, canvas_id)


async def test_same_approval_keys_in_different_tenants(engine):
    identity = ApprovalAccess(scope=ApprovalScope(kind='workspace', id=uuid4().hex), actor_id='same',
                              permissions={'submit'})
    command = ApprovalSubmission(object_type='preview', object_id='same', version='1', group_ids=('card',),
                                 snapshot_ref='original')
    async with shared(engine) as (a, b):
        requests = []
        for account in (a, b):
            async with account.session() as db:
                request = await ApprovalService(db).submit(identity, command, idempotency_key='same')
                await db.commit()
                requests.append(request)
        assert requests[0].id != requests[1].id
        for account, expected in zip((a, b), requests):
            async with account.session() as db:
                assert await ApprovalService(db).read_submitted(
                    identity, object_type='preview', object_id='same', idempotency_key='same') == expected


async def test_lease_cas_waits_for_rollback_and_prevents_late_write(engine):
    if engine.name != 'mysql':
        await engine.dispose()
        pytest.skip("需要 MySQL 行锁")
    async with shared(engine) as (a, b):
        async with a.session() as db:
            task = await TaskService(db).submit(kind="text_chat", snapshot={}, expected_target_version=8)
            await db.commit()
        async with b.session() as db:
            assert not await TaskService(db).claim(task.id, worker_id="other")
            await db.commit()
        async with a.session() as first, a.session() as next_db:
            assert await TaskService(first).claim(task.id, worker_id="old")
            waiting = asyncio.create_task(TaskService(next_db).claim(task.id, worker_id="winner"))
            done, _ = await asyncio.wait([waiting], timeout=0.15)
            assert not done
            await first.rollback()
            assert await asyncio.wait_for(waiting, timeout=5)
            await next_db.commit()
            assert not await TaskService(first).claim(task.id, worker_id="old")
            await first.commit()
        async with a.session() as db:
            for version, worker, expected in ((8, 'old', 0), (7, 'winner', 0), (8, 'winner', 1)):
                changed = await db.execute(update(Task).where(
                    Task.id == task.id, Task.worker_instance_id == worker, Task.status == 'running',
                    Task.expected_target_version == version).values(progress=80))
                assert changed.rowcount == expected
            await db.commit()
        async with a.session() as db:
            current = await db.get(Task, task.id)
            assert (current.worker_instance_id, current.progress) == ('winner', 80)


async def test_no_core_strategy_or_legacy_batch_on_business_session(engine):
    async with shared(engine) as (a, b):
        foreign, _, _ = await seed(b, 8)
        async with a.session() as db:
            with pytest.raises(ValueError):
                await db.execute(update(Project).where(Project.id == foreign.id).values(name='违规')
                                 .execution_options(dml_strategy='core_only'))
            with pytest.raises(ValueError):
                await db.run_sync(lambda session: session.bulk_update_mappings(
                    Project, [{'id': foreign.id, 'name': '违规'}]))
            with pytest.raises(ValueError):
                await db.connection()
