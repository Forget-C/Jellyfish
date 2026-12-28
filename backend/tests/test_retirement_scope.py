"""U-07、H-02 逐笔核对已审旧任务及独立检查点。"""
import json
import os
import subprocess
import sys

import pytest
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.models import Task, TaskEvent
from app.services.task_claim import maintain_queue
from tests.test_execution_inventory import inspect_inventory, snapshot
from tests.test_execution_preflight import rehearsal, loopback  # noqa: F401
from tests.test_mixed_execution import seed, replay, detach
from tests.test_storyboard_retirement import inspect_copy


@pytest.mark.asyncio
@pytest.mark.skipif(os.getenv('RUN_SCOPE33') != '1', reason='requires disposable Docker MySQL')
async def test_retire_reviewed_scope(loopback):
    with rehearsal() as (sql, _, url):
        env = dict(PATH=os.environ['PATH'], DATABASE_URL=url)
        subprocess.run([sys.executable, '-m', 'alembic', 'upgrade', 'c08023000001'], env=env, check=True)
        engine = create_async_engine(url)
        sessions = async_sessionmaker(engine)
        try:
            async with sessions.begin() as db:
                await seed(db, loopback[0])
                for key, fields in [
                    ('discard', {}), ('event', {}), ('receipt', dict(input_snapshot={'agent_request_id': 'prior'})),
                    ('mixed', dict(storyboard_interaction={'resume': {'step': 3, 'choice': '采用'}})),
                    ('unknown', dict(error_code='chapter_request_unknown')),
                ]:
                    fields.setdefault('storyboard_interaction', {'resume': {'step': 3}})
                    db.add(Task(id=key, tenant_id='one', initiator_user_id='same', project_id='p',
                                target_type='storyboard_draft', target_id='draft', kind='directing_storyboard',
                                status='failed', stage='failed', **fields))
                await db.flush()
                db.add(TaskEvent(task_id='event', cursor=1, type='failed', payload={'source': 'prior'}))
            before = await snapshot(sessions, before_role_casting=True)
            await engine.dispose()
            subprocess.run([sys.executable, '-m', 'app.scripts.migrate_database'], env=env, check=True)
            sql('SET GLOBAL read_only=ON')
            report = json.loads(inspect_inventory(url).stdout)
            assert report['revision'] == 'c09b62000001'
            assert set(report['tasks']) == {'done', 'discard', 'receipt', 'unknown', 'event', 'mixed'}
            assert report['tasks']['receipt']['keep'] == ['submission']
            assert report['tasks']['event']['keep'] == ['event:1']
            assert report['tasks']['unknown']['block'] == ['request_unknown']
            assert inspect_copy(url)['candidates']['tasks'] == ['discard']
            rejected = inspect_copy(url, '--retire-tasks', 'event', 'receipt', 'unknown', 'discard', 'mixed')
            assert rejected['blocked'] == {
                'event': 'reference', 'receipt': 'reference', 'mixed': 'reference', 'unknown': 'request_unknown'}
            assert not rejected['retired'] and before == await snapshot(sessions)
            await engine.dispose()
            assert inspect_copy(url, '--retire-tasks', 'discard')['retired'] == ['discard']
            assert not inspect_copy(url)['candidates']['tasks']
            assert detach(url)['removed'] == ['storyboard_interaction.resume.step']
            assert sql('SELECT @@global.read_only') == b'1\n'
            sql('SET GLOBAL read_only=OFF')
            await maintain_queue(sessions, restart='new')
            await replay(engine)
            before['tasks'] = [row for row in before['tasks'] if row.id != 'discard']
            next(row for row in before['tasks'] if row.id == 'done').storyboard_interaction.pop('resume')
            assert before == await snapshot(sessions)
            assert not loopback[1]
        finally:
            await engine.dispose()
