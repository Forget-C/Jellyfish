"""U-08、U-09 在相邻离线命令退出后仅凭持久记录恢复。"""
from dataclasses import replace
import os
import subprocess
import sys

import pytest
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.models import Task
from app.services.task_claim import maintain_queue
from app.services.task_service import TaskService
from tests.test_execution_inventory import snapshot
from tests.test_execution_preflight import SOURCE, RESTORE, inventory, rehearsal, queue_command, loopback  # noqa: F401
from tests.test_mixed_execution import seed, replay
from tests.test_task_admission import Policy
from tests.test_tenant_access import access
from tests.test_storyboard_retirement import inspect_copy


def upgrade(url):
    subprocess.run([sys.executable, '-m', 'app.scripts.migrate_database'],
                   env=dict(PATH=os.environ['PATH'], DATABASE_URL=url), check=True)


def close_queue(url, plan=None):
    if plan is None:
        preview = queue_command(url, ['old'])
        assert preview.returncode == 0, preview.stderr
        plan = preview.stdout
    result = queue_command(url, ['old'], plan)
    assert result.returncode == 0, result.stderr
    return plan


def task(key, **fields):
    return Task(id=key, tenant_id='one', initiator_user_id='same', project_id='p',
                target_type='chapter_analysis', target_id='chapter', kind='chapter_analysis', **fields)


@pytest.mark.asyncio
@pytest.mark.skipif(os.getenv('RUN_U08') != '1', reason='requires disposable Docker MySQL')
async def test_reenter_upgrade(tmp_path, loopback):
    with rehearsal() as (sql, dump, url):
        subprocess.run([sys.executable, '-m', 'alembic', 'upgrade', 'c08023000001'],
                       env=dict(PATH=os.environ['PATH'], DATABASE_URL=url), check=True)
        photo = tmp_path / 'photo'
        photo.write_bytes(b'synthetic')
        engine = create_async_engine(url, poolclass=NullPool)
        sessions = async_sessionmaker(engine)
        async with sessions.begin() as db:
            await seed(db, loopback[0])
            done = await db.get(Task, 'done')
            done.storyboard_interaction = {'resume': {'step': 1}, 'budget_usage': {'output': 20}}
            db.add(task('old', status='queued', stage='queued', storyboard_interaction={'resume': {'step': 7}}))
            db.add(Task(id='discard', tenant_id='one', initiator_user_id='same', project_id='p',
                        target_type='storyboard_draft', target_id='draft', kind='directing_storyboard',
                        status='failed', stage='failed', storyboard_interaction={'resume': {'step': 3}}))
        sql('SET GLOBAL read_only=ON')
        protected = await snapshot(sessions, before_role_casting=True)
        saved = tmp_path / 'backup'
        saved.write_bytes(photo.read_bytes())
        backup = dump(SOURCE)
        sql('CREATE DATABASE ' + RESTORE)
        sql(backup, RESTORE)
        assert dump(RESTORE) == backup
        reference = url.replace(SOURCE, RESTORE)
        upgrade(reference)
        assert inspect_copy(reference, '--retire-tasks', 'discard')['retired'] == ['discard']
        close_queue(reference)
        expected = inventory(reference)

        # 每个命令独立退出，源库重入时从迁移版本、引用和队列读取剩余范围。
        assert sql('SELECT version_num FROM alembic_version', SOURCE) == b'c08023000001\n'
        assert protected == await snapshot(sessions, before_role_casting=True)
        assert saved.read_bytes() == photo.read_bytes()
        upgrade(url)
        first = inventory(url)
        assert first['revision'] == 'c09b62000001'
        assert 'version:version' in first['tasks']['done']['keep']
        assert first['files']['file']['uses'] == ['p:asset_image:asset']
        upgrade(url)
        assert inventory(url) == first
        assert inspect_copy(url)['candidates']['tasks'] == ['discard']
        assert inspect_copy(url, '--retire-tasks', 'discard')['retired'] == ['discard']
        assert not inspect_copy(url)['candidates']['tasks']
        assert inventory(url)['tasks']['old']['release'] == ['queued']
        plan = close_queue(url)
        assert inventory(url) == expected
        assert not expected['tasks']['old']['release']
        closed = dump(SOURCE)
        close_queue(url, plan)
        upgrade(url)
        assert closed == dump(SOURCE)
        assert sql('SELECT @@global.read_only') == b'1\n'
        sql('SET GLOBAL read_only=OFF')
        await replay(engine)
        restored = create_async_engine(reference, poolclass=NullPool)
        await replay(restored)
        control = await snapshot(async_sessionmaker(restored))
        before = await snapshot(sessions)
        old = next(row for row in before['tasks'] if row.id == 'old')
        # 两库独立收尾，只有 old 的收尾时刻不同。
        for state in (before, control):
            # 两份副本各自追加公开终态，事件中的完成时间与各自任务一致。
            event, = [row for row in state['task_events'] if row.task_id == 'old']
            assert event.payload['status'] == 'failed' and event.cursor == 1
            assert event.payload.pop('finished_at_ts') is not None
            state['tasks'] = {row.id: {k: v for k, v in row._mapping.items()
                                      if row.id != 'old' or k not in ('finished_at', 'updated_at')}
                              for row in state['tasks']}
        assert before == control
        assert old.error_code == 'upgrade_interrupted' and old.finished_at
        async with sessions.begin() as db:
            db.add(task('new', status='queued', stage='queued', execution_progress={
                'format_version': 1, 'chapter': {'budget_usage': {'output': 17}}}))
            db.add(Task(id='empty', tenant_id='one', initiator_user_id='same', project_id='p',
                        kind='image_generation', target_type='directing_image', target_id='chapter',
                        status='queued', stage='queued'))
        after = await snapshot(sessions)
        upgrade(url)
        await maintain_queue(sessions, restart='new-worker')
        assert await snapshot(sessions) == after
        async with replace(access(engine, 'one'), policy=Policy()).session() as db, db.begin():
            service = TaskService(db)
            assert not await service.claim('old', worker_id='new-worker')
            for key in ('new', 'empty'):
                assert await service.claim(key, worker_id='new-worker')
                assert not await service.claim(key, worker_id='other')
            assert (await db.get(Task, 'new')).execution_progress['chapter']['budget_usage'] == {'output': 17}
            assert (await db.get(Task, 'empty')).execution_progress is None
        await replay(engine)
        assert photo.read_bytes() == b'synthetic' and not loopback[1]


@pytest.mark.asyncio
@pytest.mark.skipif(os.getenv('RUN_U08') != '1', reason='requires disposable Docker MySQL')
async def test_protect_message_source(loopback):
    from app.models.experiment_sessions import ExperimentMessage, ExperimentSession
    with rehearsal() as (sql, dump, url):
        upgrade(url)
        engine = create_async_engine(url, poolclass=NullPool)
        sessions = async_sessionmaker(engine)
        async with sessions.begin() as db:
            await seed(db, loopback[0])
            db.add(ExperimentSession(id='lab', tenant_id='one', lab_type='image'))
            for key in ('discard', 'unlinked'):
                db.add(Task(id=key, tenant_id='one', initiator_user_id='same', project_id='p',
                            target_type='storyboard_draft', target_id='draft', kind='directing_storyboard',
                            status='failed', stage='failed', storyboard_interaction={'resume': {'step': 3}}))
        sql('SET GLOBAL read_only=ON')
        assert inspect_copy(url)['candidates']['tasks'] == ['discard', 'unlinked']
        async with sessions.begin() as db:
            db.add(ExperimentMessage(id='history', session_id='lab', sequence=1, role='task',
                                     content='历史', task_id='discard'))
        before = dump(SOURCE)
        assert 'message:history' in inventory(url)['tasks']['discard']['keep']
        result = inspect_copy(url, '--retire-tasks', 'discard', 'unlinked')
        assert result['blocked'] == {'discard': 'reference'} and not result['retired']
        assert before == dump(SOURCE)
        assert inspect_copy(url)['candidates']['tasks'] == ['unlinked']
        assert inspect_copy(url, '--retire-tasks', 'unlinked')['retired'] == ['unlinked']
        async with sessions() as db:
            message = await db.get(ExperimentMessage, 'history')
            assert message.content == '历史' and (await db.get(Task, message.task_id)).id == 'discard'
        await engine.dispose()
