"""U-07、U-10 独占合成库中断旧队列后再启动业务服务。"""
import asyncio
from datetime import UTC, datetime
import os
import subprocess
import sys

import pytest
import sqlalchemy as sa
from fastapi import HTTPException
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.models import Chapter, Project, Task, TaskEvent
from app.services.task_claim import maintain_queue
from app.services.task_service import TaskService
from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url
from tests.simplification_baseline import workload
from tests.support.tenant import business_sessions
from tests.test_execution_preflight import queue_command, rehearsal
from .controlled import provider

ACTIVE = ('queued', 'running', 'expired')
DONE = ('failed', 'cancelled', 'succeeded')


def upgrade(env, *, latest_snapshot=None, backup=None):
    url = isolated_mysql_url(env['DATABASE_URL'])
    assert url.render_as_string(hide_password=False) == os.environ[TARGET_ENV]
    engine = sa.create_engine(url.set(drivername='mysql+pymysql'), poolclass=sa.pool.NullPool)
    assert not sa.inspect(engine).get_table_names()
    subprocess.run([sys.executable, '-m', 'alembic', 'upgrade', 'c08023000001'], env=env, check=True)
    with engine.begin() as db:
        db.execute(sa.insert(Project).values(id='old', tenant_id='default', name='合成', style='other'))
        db.execute(sa.insert(Chapter).values(id='old', project_id='old', index=1, title='原章', raw_text='原稿'))
        created = datetime.now(UTC).replace(tzinfo=None)
        for key in ACTIVE + DONE:
            status = 'running' if key == 'expired' else key
            db.execute(sa.insert(Task).values(
                id=key, tenant_id='default', initiator_user_id='admin', project_id='old',
                target_type='chapter_analysis', target_id='old', kind='chapter_analysis',
                **({'created_at': created} if latest_snapshot else {}),
                status=status, stage=status, worker_instance_id='old' if status == 'running' else None,
                deadline_at=datetime(2001, 1, 1) if key == 'expired' else None,
                result=dict(receipt=key), error_message='原失败' if key == 'failed' else None,
                input_snapshot=(latest_snapshot if latest_snapshot and key == 'running' else
                                dict(request_id='submit-' + key)),
                storyboard_interaction=dict(resume={'step': 7})))
    if backup:
        backup()
    for module in ('migrate_database', 'seed_system_data'):
        subprocess.run([sys.executable, '-m', 'app.scripts.' + module], env=env, check=True)

    def interrupt(ids=ACTIVE, approved=None):
        return queue_command(os.environ[TARGET_ENV], ids, approved)

    with engine.begin() as db:
        db.execute(sa.text("SET GLOBAL read_only=ON"))
        db.execute(sa.update(Task).where(Task.id == 'running').values(event_cursor=1))
        db.execute(sa.insert(TaskEvent).values(task_id='running', cursor=1, type='task.status', payload={'status': 'running'}))
        original = db.execute(sa.select(Task).order_by(Task.id)).all()
        blocked = interrupt()
        assert blocked.returncode and '停写' in blocked.stderr, blocked.stderr
        assert db.scalar(sa.text('SELECT @@global.read_only')) == 1
    with engine.begin() as db:
        assert db.execute(sa.select(Task).order_by(Task.id)).all() == original
    with engine.begin() as db:
        db.execute(sa.text("CREATE EVENT wake_queue ON SCHEDULE EVERY 1 DAY DO SELECT 1"))
    scheduled = interrupt()
    assert scheduled.returncode and '停写' in scheduled.stderr, scheduled.stderr
    with engine.begin() as db:
        assert db.scalar(sa.text('SELECT @@global.read_only')) == 1
        assert db.execute(sa.select(Task).order_by(Task.id)).all() == original
        db.execute(sa.text("DROP EVENT wake_queue"))
    partial = interrupt(ACTIVE[:1])
    assert partial.returncode and "范围变化" in partial.stderr, partial.stderr
    initial = interrupt()
    assert initial.returncode == 0, initial.stderr
    with engine.begin() as db:
        db.execute(sa.update(Task).where(Task.id == 'queued').values(input_snapshot={'request_id': 'changed'}))
    stale = interrupt(approved=initial.stdout)
    assert stale.returncode and '清单内容变化' in stale.stderr
    with engine.begin() as db:
        assert db.scalar(sa.select(Task.status).where(Task.id == 'queued')) == 'queued'
        db.execute(sa.update(Task).where(Task.id == 'queued').values(input_snapshot={'request_id': 'submit-queued'}))
    plan = interrupt()
    assert plan.returncode == 0, plan.stderr
    for _ in range(2):
        result = interrupt(approved=plan.stdout)
        assert result.returncode == 0, result.stderr
    with engine.begin() as db:
        assert db.scalar(sa.text('SELECT @@global.read_only')) == 1
        assert db.execute(sa.select(Task).where(Task.id.in_(DONE)).order_by(Task.id)).all() == [
            row for row in original if row.id in DONE]
    with engine.begin() as db:
        events = db.execute(sa.select(TaskEvent).where(TaskEvent.task_id == 'running').order_by(TaskEvent.cursor)).all()
        assert [(r.cursor, r.type, r.payload['status']) for r in events] == [
            (1, 'task.status', 'running'), (2, 'task.status', 'failed')]
        assert db.scalar(sa.select(Task.event_cursor).where(Task.id == 'running')) == 2
    with engine.begin() as db:
        db.execute(sa.text('SET GLOBAL read_only=OFF'))


async def replay(url, *, latest_snapshot=None):
    engine = create_async_engine(url)
    try:
        sessions = async_sessionmaker(engine)
        await maintain_queue(sessions, restart='new')
        await maintain_queue(sessions)
        business = await business_sessions(engine)
        async with business.begin() as db:
            service = TaskService(db)
            for key in ACTIVE:
                assert await service.reserve_claim(key, 'new', poll=False) is None
                assert not await service.claim(key, worker_id='new')
                row = await service.finish(key, result={'receipt': '过期交付'})
                assert row.status == 'failed' and row.error_code == 'upgrade_interrupted'
                assert row.error_message == '升级中断' and row.finished_at and not row.worker_instance_id
                expected = latest_snapshot if latest_snapshot and key == 'running' else dict(request_id='submit-' + key)
                assert row.input_snapshot == expected
                assert row.result == dict(receipt=key)
            for key in ACTIVE + DONE:
                for request_id in ('submit-' + key, 'new-' + key):
                    with pytest.raises(HTTPException) as expired:
                        await service.retry(key, request_id=request_id, reject_active=True)
                    assert expired.value.status_code == 409 and expired.value.detail == 'task_retry_basis_unavailable'
            assert await db.scalar(sa.select(sa.func.count()).select_from(Task)) == 6
    finally:
        await engine.dispose()


@pytest.mark.skipif(os.getenv('RUN_U07') != '1', reason='requires disposable Docker MySQL')
def test_retired_queue(monkeypatch):
    with rehearsal() as (_, _, url):
        monkeypatch.setenv(TARGET_ENV, url)
        with workload(iter([]), mysql=True, initialize=upgrade, provider_handler=provider) as (client, _, calls, _):
            def read():
                return [client.get('/api/v1/' + path).raise_for_status().json()['data'] for path in
                        ['studio/chapters/old', *(f'film/tasks/{key}/result' for key in ACTIVE + DONE)]]

            before = read()
            asyncio.run(replay(url))
            assert read() == before and before[0]['raw_text'] == '原稿'
            assert not calls
