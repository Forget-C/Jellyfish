"""H-08 在上版结构保留原调用，升级后只允许按原调用补差。"""
import asyncio
import json
import os
import subprocess
import sys

import pytest
import sqlalchemy as sa
from langchain_core.messages import AIMessage
from sqlalchemy.ext.asyncio import create_async_engine

from app.agent_execution.calls import CallRef
from app.core.identity import SingleUserIdentityProvider
from app.core.tenant_access import TenantAccess
from app.models import Chapter, Project, Task
from app.services.directing.task_budget import ChapterBudget
from app.services.task_service import TaskService
from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url
from tests.simplification_baseline import workload
from .controlled import provider

CASES = ('unsent', 'sent', 'partial', 'received', 'conflict', 'unknown')


def progress(key):
    settled = {}
    if key in ('sent', 'partial', 'received', 'conflict'):
        settled['requests'] = 1
    if key in ('received', 'conflict'):
        settled.update(input=7000, output=0)
    usage = {}
    for resource, amount in dict(requests=1, input=10000, output=4000).items():
        held = 0 if key == 'unsent' or resource in settled else amount
        usage[resource] = settled.get(resource, held)
        usage['pending_' + resource] = held
    call = dict(operation=key, owner='old', scope=['old:0:2'], input=10000, output=4000,
                status='received' if key == 'conflict' else key, settled=settled)
    state = dict(operation_usage=usage, budget_usage=dict(usage, output=0))
    result = dict(format_version=1, chapter=state, calls={key: call}, source_basis='original')
    if key in ('conflict', 'received'):
        state['unvalidated_responses'] = [dict(key=key, response={'content': '完整旧结果'})]
    if key == 'conflict':
        result['usage_review'] = [dict(call_id=key, owner='old', reason='conflict')]
    return result


def upgrade(env):
    url = isolated_mysql_url(env['DATABASE_URL']).set(drivername='mysql+pymysql')
    assert url.database.startswith('jellyfish_check_retirement_')
    engine = sa.create_engine(url, poolclass=sa.pool.NullPool)
    assert not sa.inspect(engine).get_table_names()

    def run(*args):
        subprocess.run([sys.executable, '-m', *args], env=env, check=True)

    run('alembic', 'upgrade', 'c08023000001')
    with engine.begin() as db:
        db.execute(sa.insert(Project).values(id='old', tenant_id='default', name='合成', style='other'))
        db.execute(sa.insert(Chapter).values(id='old', project_id='old', index=1, title='原章', raw_text='原稿'))
        for key in CASES:
            db.execute(sa.insert(Task).values(
                id=key, tenant_id='default', initiator_user_id='admin', project_id='old',
                target_type='chapter_analysis', target_id='old', kind='chapter_analysis',
                status='failed', stage='failed', execution_progress=progress(key),
                error_code='chapter_request_unknown' if key == 'unknown' else 'stopped',
                input_snapshot=dict(operation_root=key, request_id='submit-' + key),
                storyboard_interaction=dict(resume={'step': 13}, messages=['旧消息'] * 4)))
    run('app.scripts.migrate_database')
    run('app.scripts.seed_system_data')


async def verify():
    engine = create_async_engine(isolated_mysql_url(os.environ[TARGET_ENV]))
    try:
        principal = await SingleUserIdentityProvider().current()
        access = TenantAccess(principal, engine, execution=('sent', 'old'))

        async def read():
            async with TenantAccess(principal, engine).session() as db:
                rows = list(await db.scalars(sa.select(Task)))
                assert len(rows) == len(CASES)
                for row in rows:
                    assert row.input_snapshot == dict(operation_root=row.id, request_id='submit-' + row.id)
                    assert row.status == 'failed' and not row.worker_instance_id
                    assert row.storyboard_interaction == dict(resume={'step': 13}, messages=['旧消息'] * 4)
                    if row.id != 'sent':
                        assert row.execution_progress == progress(row.id)
                return next(row.execution_progress for row in rows if row.id == 'sent')

        assert await read() == progress('sent')
        budget = ChapterBudget('chapter_analysis', 180, {'budget_usage': {'stages': {}}})
        budget.operation_root = budget.task_id = budget.source_call = 'sent'
        budget.worker_id = 'old'
        budget.source_basis = 'original'
        budget.remember(AIMessage(content='禁止覆盖手改'))
        budget.source_usage = dict(input=7000, output=1500)
        for owner in ('other', 'old', 'old'):
            budget.source_ref = CallRef('sent', owner, 'model', frozenset({'old:0:2'}))
            async with access.sessions().begin() as db:
                assert await TaskService(db).record_chapter_request(budget, 'old', False) is False
            state = await read()
            usage = state['chapter']['operation_usage']
            if owner == 'other':
                assert usage == progress('sent')['chapter']['operation_usage']
                assert state['usage_review'][0]['call_id'] == 'sent'
            else:
                assert usage == dict(requests=1, input=7000, output=1500, pending_requests=0,
                                     pending_input=0, pending_output=0, released_input=3000, released_output=2500)
                assert state['chapter']['budget_usage'] == usage
                assert state['calls']['sent']['status'] == 'late'
                assert set(state['chapter']) == {'operation_usage', 'budget_usage'}
    finally:
        await engine.dispose()


@pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires empty loopback retirement database')
def test_old_calls():
    with workload(iter([]), mysql=True, initialize=upgrade, provider_handler=provider) as (client, _, calls, _):
        def inventory():
            result = subprocess.run([sys.executable, '-m', 'app.scripts.execution_inventory'],
                                    env=dict(os.environ, JELLYFISH_STORYBOARD_COPY_URL=os.environ[TARGET_ENV]),
                                    capture_output=True, text=True, check=True)
            return json.loads(result.stdout)['tasks']

        def read(path):
            return client.get(path).raise_for_status().json()['data']

        def receipts():
            return [read(f'/api/v1/film/tasks/{key}/result') for key in CASES]

        path = '/api/v1/studio/chapters/old'
        client.patch(path, json=dict(expected_basis_version=read(path)['basis_version'],
                                     raw_text='后来手改')).raise_for_status()
        edited = read(path)
        frozen = receipts()
        before = inventory()
        assert set(before) == set(CASES)
        assert all('generation_unknown' in before[key]['block'] and not before[key]['remove'] for key in CASES)
        assert 'request_unknown' in before['unknown']['block']
        asyncio.run(verify())
        assert inventory() == before
        assert receipts() == frozen and read(path) == edited and edited['raw_text'] == '后来手改'
        assert not calls
