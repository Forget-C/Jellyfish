"""M-05. 同一助手指令的三版受理与独立回报。"""
import asyncio
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory

import pymysql
import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine

from tests.agent_validation import lab_mysql_isolation
from tests.agent_validation.controlled import provider
from tests.agent_validation.lab_background import _history
from tests.agent_validation.lab_mysql_admission import _wait
from tests.agent_validation.lab_mysql_answers import _tool, _windows
from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url
from tests.simplification_baseline import workload

BASE = '/api/v1/studio'


@pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL 8')
def test_settlement():
    cases = iter([_tool('read_canvas'), ('已提交', 'stop'), ('首版', 'stop'), ('第二版', 'stop'), ('', 'unknown')] * 2)
    with workload(cases, mysql=True, provider_handler=provider) as (_, _, receipts, _), TemporaryDirectory() as root:
        target = isolated_mysql_url(os.environ[TARGET_ENV])
        module = lab_mysql_isolation.__name__
        (Path(root) / 'member').write_text('alice')
        with pymysql.connect(**target.translate_connect_args(username='user'), autocommit=True) as db, db.cursor() as cursor:
            cursor.execute('UPDATE models SET capability_profile=%s', (json.dumps({
                'native_streaming': {'declaration': 'unsupported'},
                'tool_calling': {'declaration': 'supported'},
            }),))
        with _windows(Path(root), application=module, worker_module=module) as client:
            for index, order in enumerate(((0, 1), (1, 0))):
                verify(client, receipts, target, index, order)


def verify(client, receipts, target, index, order):
    canvas = client.post(BASE + '/generation-canvases', json={'name': 's02e6-75'}).raise_for_status().json()['data']
    path = BASE + '/generation-canvases/' + canvas['id']
    url = BASE + '/chat/sessions/canvas/' + canvas['id']
    card = dict(id='m', type='model.text', model_id='model',
                prompt=dict(segments=[dict(id='body', kind='text', text='Frozen prompt')]))
    save = dict(request_id='initial', expected_revision=0, document=dict(canvas['document'], cards=[card]))
    client.put(path, json=save).raise_for_status()
    current = client.get(path).raise_for_status().json()['data']
    context = dict(revision=current['revision'], draft=current['document'], scope='selection', card_ids=['m'])
    command = dict(request_id='versions', text='请按当前配置生成三版', context=context)
    accepted = client.post(url + '/turns', json=command).raise_for_status().json()

    def runs():
        return client.get(path + '/runtime').raise_for_status().json()['data']['runs']

    def result(key):
        return client.get(f'/api/v1/film/tasks/{key}/result').raise_for_status().json()['data']

    _wait(lambda: runs() and runs()[0]['nodes'][0]['status'] == 'succeeded')
    first = runs()[0]
    original = result(first['nodes'][0]['task_id'])
    _wait(lambda: len(runs()) == 3 and runs()[-1]['nodes'][0]['status'] == 'failed')
    snapshot = runs()
    ids = [r['nodes'][0]['task_id'] for r in snapshot]
    frozen = list(map(result, ids))
    _wait(lambda: _history(client, url)['turns'][0]['generation']['state'] == 'failed')
    history = _history(client, url)['turns'][0]['generation']
    assert [v['run_id'] for v in history['versions']] == [r['id'] for r in snapshot]
    assert [t['status'] for t in frozen] == ['succeeded', 'succeeded', 'failed']
    assert frozen[2]['error'] and history['versions'][2]['error']
    assert all(t['operation_source'] == 'assistant' for t in frozen)
    assert frozen[0] == original and snapshot[0] == first
    print('failure', frozen[2]['error_code'], history['versions'][2]['error'])
    assert len(receipts) == 5 * (index + 1) and all(
        r['request']['messages'][-1]['content'] == 'Frozen prompt' for r in receipts[-3:])
    asyncio.run(settle(target, ids, order))
    assert client.post(url + '/turns', json=command).json() == accepted
    assert runs() == snapshot and list(map(result, ids)) == frozen
    assert _history(client, url)['turns'][0]['generation'] == history
    assert len(receipts) == 5 * (index + 1)


async def settle(target, ids, order):
    from pydantic import TypeAdapter
    from app.agent_execution import CallRef
    from app.core.contracts.model_provider import ProviderChatResult
    from app.core.integrations.media_provider import ProviderDataError
    from app.services.task_service import TaskService
    from app.core.identity import Principal
    from app.core.tenant_access import TenantAccess
    from app.models.task import Task

    engine = create_async_engine(target)
    principal = Principal(user=dict(user_id='alice', display_name='alice'),
                          membership=dict(tenant_id='default', is_tenant_admin=False))
    access = TenantAccess(principal, engine)

    async def read():
        async with access.session() as db:
            tasks = [await db.get(Task, key) for key in ids]
            assert all(t.input_snapshot['operation_root'] == ids[0] for t in tasks)
            return [t.execution_progress for t in tasks]

    async def report(index, output, *, ref=None):
        async with access.sessions().begin() as db:
            usage = ProviderChatResult([], dict(prompt_tokens=0 if index == 0 else 19, completion_tokens=output))
            active, _ = await TaskService(db).record_model_response(ids[index], ref or refs[index], usage, keep_text=True)
            assert not active

    try:
        initial = await read()
        refs = []
        for i, progress in enumerate(initial):
            call, = progress['calls'].values()
            ref = TypeAdapter(CallRef).validate_python(call['ref'])
            assert progress['requests'][ref.call_id]['operation'] == ids[0]
            assert ('operation' in progress['layers']) == (i == 0)
            refs.append(ref)
        assert len({r.call_id for r in refs}) == 3
        op = initial[0]['layers']['operation']
        assert op['settled']['requests'] == 2 and op['settled']['output'] == 15
        held = op['reserved']
        assert held['requests'] == 1 and held['output'] > 0
        with pytest.raises(ProviderDataError, match='unmatched'):
            await report(2, 7, ref=refs[1])
        amounts = [0, 5, 7]
        # 由第三个连接锁住首任务。两笔回报均已请求同一行锁后才放行。
        pending = []
        async with engine.begin() as db:
            await db.execute(text('SELECT id FROM tasks WHERE id=:id FOR UPDATE'), dict(id=ids[0]))
            for count, i in enumerate(order, 1):
                pending.append(asyncio.create_task(report(i, amounts[i])))
                async with asyncio.timeout(10):
                    while await db.scalar(text(
                        'SELECT COUNT(DISTINCT requesting_thread_id) FROM performance_schema.data_lock_waits '
                        'WHERE blocking_thread_id=PS_CURRENT_THREAD_ID()')) != count:
                        await asyncio.sleep(.02)
                assert all(not job.done() for job in pending)
        await asyncio.gather(*pending)
        with pytest.raises(ProviderDataError, match='conflict'):
            await report(0, 1)
        partial = (await read())[0]['layers']['operation']
        assert partial['reserved'] == held and partial['settled'] == dict(requests=2, input=19, output=5)
        await asyncio.gather(report(2, 7), report(2, 7))
        final = await read()
        total = final[0]['layers']['operation']
        assert total['settled'] == dict(requests=3, input=38, output=12)
        assert not any(total['reserved'].values()) and not final[0]['pending_tasks']
        for i, progress in enumerate(final):
            assert progress['layers']['task']['settled']['output'] == amounts[i]
        await asyncio.gather(*(report(i, amount) for i, amount in enumerate(amounts)))
        assert await read() == final
        print(order, ids, total['settled'])
    finally:
        await engine.dispose()
