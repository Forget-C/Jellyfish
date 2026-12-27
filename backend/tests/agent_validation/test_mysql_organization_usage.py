"""首任务结束后并发批准同一追加，接管时原调用迟到。"""
import asyncio
from concurrent.futures import ThreadPoolExecutor
from functools import partial
import os
from threading import Event
from uuid import uuid4

import pytest
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url
from .controlled import provider, wait_for, workload
from .test_mysql_late_usage import late_reporter
from .test_shooting_batch import data, prepare
from .test_shooting_organization_baseline import answers


@pytest.mark.skipif(not os.getenv(TARGET_ENV), reason="requires fresh isolated MySQL")
def test_organization_late_usage():
    arrived, release = Event(), Event()

    def delay(_):
        arrived.set()
        assert release.wait(30)
        return '{"groups":[]}'

    replies = iter([*list(answers('extend'))[:3], (delay, 'stop')])
    usage = dict(prompt_tokens=7000, completion_tokens=1500, total_tokens=8500)
    with workload(replies, provider_handler=partial(provider, usage=usage), mysql=True) as (client, _, calls, launch):
        path, body = prepare(client, '红伞落地。蓝帽落地。')
        query = dict(project_id='project')
        revision = body['revision']
        for key, name in zip('ab', ['红伞', '蓝帽']):
            change = dict(revision=revision, scene_id=key, scope='object', object_id='new',
                          choices={'new': None}, object_kind='prop', object_action='add', object_name=name,
                          object_span=dict(start=0, end=5))
            revision = data(client.put(path + '/context', params=query, json=change))['revision']

        def overview():
            return data(client.get(path + '/cross-scene-objects', params=query))

        def result(key):
            return data(client.get(f'/api/v1/film/tasks/{key}/result'))

        items = overview()['items']
        visible = {row['candidate']['id']: row['task_id'] for row in items}
        members = {row['candidate']['id']: row['task_id'] for row in items if row['candidate']['name'] == '红伞'}
        request = dict(request_id=str(uuid4()), revision=revision, scope='custom', members=members,
                       visible=visible, request_limit=2)
        accepted = data(client.post(path + '/object-organization', params=query, json=request))
        task, = accepted['organization_tasks']
        worker = launch()
        wait_for(worker, lambda: overview()['report'])
        original = result(task)
        assert original['status'] == 'succeeded' and len(calls) == 3

        def approve(amount):
            response = client.post(path + '/object-organization/' + task + '/retry',
                                   params=dict(query, additional_requests=amount))
            child, = data(response)['organization_tasks']
            return child

        try:
            with ThreadPoolExecutor(2) as pool:
                child, replay = pool.map(approve, [1, 1])
            assert replay == child and arrived.wait(30)
            asyncio.run(interrupt(child, release, result, overview))
            assert approve(1) == child
            assert '模型请求 2/3' in calls[-1]['request']['messages'][0]['content']
            assert result(task)['result'] == original['result']
            assert len(calls) == result(task)['usage']['plan']['requests'] == 4
            assert overview()['items'] == items
        finally:
            release.set()


async def interrupt(child, release, result, overview):
    from app.core.identity import Principal
    from app.core.tenant_access import TenantAccess
    from app.models.task import Task
    from app.services.task_service import TaskService

    engine = create_async_engine(isolated_mysql_url(os.environ[TARGET_ENV]))
    try:
        async with async_sessionmaker(engine)() as db:
            template = await db.get(Task, child)
        principal = Principal(user=dict(user_id=template.initiator_user_id, display_name='作者'),
                              membership=dict(tenant_id=template.tenant_id, is_tenant_admin=False))
        access = TenantAccess(principal, engine)
        root = template.input_snapshot['operation_root']
        assert result(root)['status'] == 'succeeded'
        async with access.sessions().begin() as db:
            assert await TaskService(db).requeue_storyboard(child, worker_id=template.worker_instance_id)
        frozen, before = result(child), overview()
        assert frozen['error_code'] == 'chapter_request_unknown'
        report = late_reporter(access, template)
        async with access.session() as db:
            held = (await db.get(Task, root)).execution_state['operation_usage']
        assert held['pending_requests'] == 1
        assert await report('scope') == held
        release.set()
        for _ in range(100):
            async with access.session() as db:
                total = (await db.get(Task, root)).execution_state['operation_usage']
            if not total['pending_requests']:
                break
            await asyncio.sleep(.05)
        print(total)
        assert total['requests'] == 4 and total['input'] == 28000 and total['output'] == 6000
        for key in ('input', 'output', 'requests'):
            assert not total['pending_' + key]
        for key, actual in [('input', 7000), ('output', 1500)]:
            assert total['released_' + key] - held['released_' + key] == max(0, held['pending_' + key] - actual)
        settled = result(child)
        assert settled['usage']['stages'] == frozen['usage']['stages']
        plan = settled['usage']['plan']
        assert (plan['requests'], plan['input_tokens'], plan['output_tokens']) == (4, 28000, 6000)
        assert await asyncio.gather(report(), report()) == [total, total]
        assert result(child) == settled
        assert result(child)['result'] == frozen['result'] and result(child)['status'] == 'failed'
        assert overview() == before
    finally:
        await engine.dispose()
