"""U-05 在独占升级副本验证全章线索、逐场提取与统一整理。"""
import asyncio
import os
import subprocess
import sys

import pytest
import sqlalchemy as sa
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.identity import SingleUserIdentityProvider
from app.core.tenant_access import TenantAccess
from app.models import Chapter, Project, Task
from app.models.directing import StoryboardDraft
from app.services.task_claim import maintain_queue
from app.services.task_service import TaskService
from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url
from tests.simplification_baseline import workload
from tests.test_execution_preflight import queue_command, rehearsal
from .controlled import provider

ACTIVE = ('clues', 'one', 'two', 'organize')


def populate(db):
    db.execute(sa.insert(Project).values(id='old', tenant_id='default', name='合成', style='other'))
    db.execute(sa.insert(Chapter).values(id='old', project_id='old', index=1, title='原章', raw_text='原稿'))
    db.execute(sa.insert(StoryboardDraft).values(id='draft', chapter_id='old', revision=1, stage='editing',
                                               name='原草稿', raw_text='原稿', scenes=[]))

    def add(key, kind, target, status, stage, result=None, **snapshot):
        db.execute(sa.insert(Task).values(
            id=key, tenant_id='default', initiator_user_id='admin', project_id='old',
            target_type=target, target_id='old' if key == 'other' else 'draft', kind=kind,
            status=status, stage=stage, worker_instance_id='old' if status == 'running' else None,
            result=result, input_snapshot=dict(request_id='submit-' + key, **snapshot),
            storyboard_interaction=dict(resume={'step': 7})))

    add('clues', 'directing_chapter_clues', 'storyboard_clues', 'running', 'running')
    for key, status, stage in [('one', 'running', 'running'), ('two', 'queued', 'waiting_chapter_clues')]:
        add(key, 'directing_object_extract', 'storyboard_objects', status, stage,
            {'receipt': '局部成果'} if key == 'one' else None, clue_task='clues', organization_task='organize',
            agent_input={'sequence_id': key}, task_public_metadata={'draft_id': 'draft', 'chapter_id': 'old'})
    add('organize', 'directing_object_organize', 'storyboard_organization', 'queued', 'waiting_extractions',
        clue_task='clues', agent_input={'scenes': ['one', 'two']})
    add('other', 'chapter_analysis', 'chapter_analysis', 'succeeded', 'succeeded', {'receipt': '独立成果'})


async def demonstrate_release(url):
    """在回滚事务中先证实同组数据能被正常终态通知唤醒。"""
    engine = create_async_engine(url)
    try:
        principal = await SingleUserIdentityProvider().current()
        async with TenantAccess(principal, engine).session() as db:
            service = TaskService(db)
            await service.finish('clues', error='原线索失败')
            assert (await db.get(Task, 'two')).stage == 'queued'
            await service.finish('one', error='原提取失败')
            assert (await db.get(Task, 'organize')).stage == 'waiting_extractions'
            await service.finish('two', error='原提取失败')
            assert (await db.get(Task, 'organize')).stage == 'queued'
            await db.rollback()
    finally:
        await engine.dispose()


def upgrade(env):
    url = isolated_mysql_url(env['DATABASE_URL'])
    assert url.render_as_string(hide_password=False) == os.environ[TARGET_ENV]
    engine = sa.create_engine(url.set(drivername='mysql+pymysql'), poolclass=sa.pool.NullPool)
    assert not sa.inspect(engine).get_table_names()
    subprocess.run([sys.executable, '-m', 'alembic', 'upgrade', 'c08023000001'], env=env, check=True)
    with engine.begin() as db:
        populate(db)
    for module in ('migrate_database', 'seed_system_data'):
        subprocess.run([sys.executable, '-m', 'app.scripts.' + module], env=env, check=True)
    asyncio.run(demonstrate_release(url))
    with engine.begin() as db:
        db.execute(sa.text("SET GLOBAL read_only=ON"))
        original = db.execute(sa.select(Task).order_by(Task.id)).all()
        snapshot = next(row.input_snapshot for row in original if row.id == 'organize')
        db.execute(sa.update(Task).where(Task.id == 'organize').values(
            input_snapshot={**snapshot, 'agent_input': {'scenes': ['one', 'absent']}}))

    def interrupt(ids=ACTIVE, approved=None):
        return queue_command(os.environ[TARGET_ENV], ids, approved)

    rejected = interrupt(ACTIVE)
    assert rejected.returncode and '场次清单不完整' in rejected.stderr
    with engine.begin() as db:
        assert db.scalar(sa.text('SELECT @@global.read_only')) == 1
        db.execute(sa.update(Task).where(Task.id == 'organize').values(input_snapshot=snapshot))
    with engine.begin() as db:
        db.execute(sa.update(StoryboardDraft).values(task_ids=['one']))
    malformed = interrupt()
    assert malformed.returncode and '未核实' in malformed.stderr
    with engine.begin() as db:
        db.execute(sa.update(StoryboardDraft).values(task_ids={}))
    plan = interrupt()
    assert plan.returncode == 0, plan.stderr
    for ids in (ACTIVE[:-1], ACTIVE, ACTIVE):
        result = interrupt(ids, plan.stdout)
        if ids == ACTIVE:
            assert not result.returncode, result.stderr
        else:
            assert result.returncode and '范围变化' in result.stderr
            with engine.begin() as db:
                current = db.execute(sa.select(Task).order_by(Task.id)).all()
                assert [(r.id, r.status, r.stage, r.input_snapshot, r.result) for r in current] == [
                    (r.id, r.status, r.stage, r.input_snapshot, r.result) for r in original]
    with engine.begin() as db:
        db.execute(sa.text('SET GLOBAL read_only=OFF'))


async def replay(url, calls):
    engine = create_async_engine(url)
    try:
        await maintain_queue(async_sessionmaker(engine), restart='new')
        principal = await SingleUserIdentityProvider().current()
        sessions = TenantAccess(principal, engine).sessions()
        for key in ACTIVE * 2:
            async with sessions.begin() as db:
                service = TaskService(db)
                assert not await service.claim(key, worker_id='new')
                await service.finish(key, result={'receipt': '迟到'})
            async with sessions.begin() as db:
                rows = {row.id: row for row in await db.scalars(sa.select(Task))}
                assert set(rows) == {*ACTIVE, 'other'}
                assert rows['organize'].result is None and not calls
                for task in ACTIVE:
                    row = rows[task]
                    assert row.status == row.stage == 'failed' and row.error_code == 'upgrade_interrupted'
                    assert row.input_snapshot['request_id'] == 'submit-' + task
    finally:
        await engine.dispose()


@pytest.mark.skipif(os.getenv('RUN_U05') != '1', reason='requires disposable Docker MySQL')
def test_retired_batch(monkeypatch):
    with rehearsal() as (_, _, url):
        monkeypatch.setenv(TARGET_ENV, url)
        with workload(iter([]), mysql=True, initialize=upgrade, provider_handler=provider) as (client, _, calls, _):
            def read():
                return [client.get('/api/v1/' + path).raise_for_status().json()['data'] for path in
                        ['studio/chapters/old', 'film/tasks/one/result', 'film/tasks/other/result']]

            before = read()
            asyncio.run(replay(url, calls))
            assert read() == before and before[0]['raw_text'] == '原稿'
            assert before[1]['result'] == {'receipt': '局部成果'}
            assert before[2]['result'] == {'receipt': '独立成果'}
            assert not calls
