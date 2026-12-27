"""M-06 在真实分镜外发期间接管，交换风险许可和原回执的先后。"""
import asyncio
from functools import partial
import json
import os
from threading import Event
from uuid import uuid4

import pymysql
import pytest
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url
from tests.test_execution_preflight import rehearsal
from .controlled import CHAPTER, wait_for
from .shooting_baseline import DIRECTING, SCENES, SOURCE, stream_provider
from .storyboard_receipts import storyboard_workload
from .test_shooting_batch import data


async def reclaim(url, key):
    from app.core.identity import Principal
    from app.core.tenant_access import TenantAccess
    from app.models.task import Task
    from app.services.task_service import TaskService

    engine = create_async_engine(url)
    try:
        async with async_sessionmaker(engine)() as db:
            task = await db.get(Task, key)
        principal = Principal(user=dict(user_id=task.initiator_user_id, display_name='作者'),
                              membership=dict(tenant_id=task.tenant_id, is_tenant_admin=False))
        async with TenantAccess(principal, engine).sessions().begin() as db:
            assert await TaskService(db).requeue_storyboard(key, worker_id=task.worker_instance_id, stopped=False)
    finally:
        await engine.dispose()


@pytest.mark.skipif(os.getenv('RUN_M06') != '1', reason='requires disposable Docker MySQL')
@pytest.mark.parametrize('first', ['approval', 'receipt'])
def test_duplicate_risk(monkeypatch, first):
    arrived = [Event(), Event()]
    release = [Event(), Event()]
    seen = []

    def answer(request):
        body = json.loads(next(m['content'] for m in reversed(request['messages']) if m['role'] == 'user'))
        if 'storyboard_draft' in body:
            seen.append('review')
            return json.dumps(dict(issues=[]))
        excerpt = body['script_text']
        index = len(seen)
        seen.append(excerpt)
        if index < 2:
            arrived[index].set()
            assert release[index].wait(60)
        return json.dumps(dict(shots=[dict(id='old' if index < 2 else 'new', excerpt=excerpt)]))

    usage = dict(prompt_tokens=200, completion_tokens=100, total_tokens=300)
    with rehearsal() as (_, _, target):
        monkeypatch.setenv(TARGET_ENV, target)
        url = isolated_mysql_url(target)

        def ledger(key):
            with pymysql.connect(**url.translate_connect_args(username='user')) as db, db.cursor() as cursor:
                cursor.execute('SELECT execution_progress FROM tasks WHERE id=%s', (key,))
                progress = json.loads(cursor.fetchone()[0])
                return progress['storyboard']['operation_usage'], progress['calls']

        handler = partial(stream_provider, usage=[usage] * 4)
        with storyboard_workload(answer, mysql=True, provider_handler=handler) as (client, _, receipts, launch):
            def get(path):
                return data(client.get(path))

            def result(key):
                return get(f'/api/v1/film/tasks/{key}/result')

            data(client.patch(CHAPTER, json=dict(raw_text=SOURCE, expected_basis_version=get(CHAPTER)['basis_version'])))
            worker = launch()
            risks = []
            try:
                for index, scene in enumerate(SCENES):
                    start = SOURCE.index(scene['excerpt'])
                    sequence = data(client.post(DIRECTING + '/sequences', json=dict(
                        title=scene['title'], position=index, source_version=get(DIRECTING)['source_version'],
                        span=dict(start=start, end=start + len(scene['excerpt'])))))
                    path = DIRECTING + '/sequences/' + sequence['id'] + '/storyboards'
                    command = dict(request_id=str(uuid4()), name=scene['title'], text_model_id='model',
                                   pending_modality='video', basis_token=get(path + '/basis')['token'], interactive=True)
                    accepted = data(client.post(path, json=command))
                    key = accepted['task_id']
                    canvas = '/api/v1/studio/generation-canvases/' + accepted['canvas_id'] + '?project_id=project'
                    wait_for(worker, arrived[index].is_set)
                    asyncio.run(reclaim(url, key))
                    frozen = result(key)
                    assert frozen['error_code'] == 'chapter_request_unknown', frozen
                    assert ledger(key)[0]['pending_requests'] == 1
                    assert data(client.post(path, json=command))['task_id'] == key
                    retry = path + '/' + key + '/retry'
                    body = dict(request_id=str(uuid4()), basis_token=get(retry + '/basis')['basis']['token'])
                    denied = client.post(retry, json=body)
                    assert denied.status_code == 409 and '重复计费' in denied.text, denied.text
                    risks.append((key, retry, body, canvas, get(canvas), frozen))

                (a, retry, body, canvas, initial, _), (b, other, second, untouched, before, _) = risks
                assert seen == [s['excerpt'] for s in SCENES]
                approved = dict(body, accept_duplicate_for_task_id=a)

                def settle():
                    release[0].set()
                    wait_for(worker, lambda: ledger(a)[0]['pending_requests'] == 0)
                    call, = ledger(a)[1].values()
                    assert call['status'] == 'late' and call['settled'] == dict(requests=1, input=200, output=100)

                if first == 'receipt':
                    settle()
                    for _ in range(2):
                        assert client.post(retry, json=approved).status_code == 409
                    final = initial
                    count = 1
                else:
                    child = data(client.post(retry, json=approved))['task_id']
                    assert data(client.post(retry, json=approved))['task_id'] == child
                    wait_for(worker, lambda: result(child)['status'] in ('failed', 'succeeded'))
                    assert result(child)['status'] == 'succeeded', result(child)
                    final = get(canvas)
                    assert final['revision'] == initial['revision'] + 1
                    assert final['document']['storyboard']['task_id'] == child
                    assert seen[2:] == [SCENES[0]['excerpt'], 'review']
                    assert ledger(a)[0]['pending_requests'] == 1
                    settle()
                    assert data(client.post(retry, json=approved))['task_id'] == child
                    count = 3
                assert client.post(retry, json=dict(approved, request_id=str(uuid4()))).status_code == 409
                assert client.post(other, json=second).status_code == 409
                assert client.post(other, json=dict(second, accept_duplicate_for_task_id=a)).status_code == 409
                assert ledger(b)[0]['pending_requests'] == 1
                release[1].set()
                wait_for(worker, lambda: ledger(b)[0]['pending_requests'] == 0)
                for key, expected in [(a, count), (b, 1)]:
                    used, calls = ledger(key)
                    original, = calls.values()
                    assert original["status"] == "late" and original["settled"] == dict(requests=1, input=200, output=100)
                    assert not any(used["pending_" + resource] for resource in ("requests", "input", "output"))
                    print(first, key, used)
                    assert (used['requests'], used['input'], used['output']) == (expected, 200 * expected, 100 * expected)
                for key, _, _, _, _, original in risks:
                    reread = result(key)
                    for field in ("status", "error_code", "error", "result"):
                        assert reread[field] == original[field]
                assert get(canvas) == final and get(untouched) == before
                assert len(receipts) == len(seen) == count + 1
            finally:
                for event in release:
                    event.set()
