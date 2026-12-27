"""每个节点使用一个新的隔离 MySQL 库，在真实事务之间重启 Worker。"""
import asyncio
import json
import os
import signal
from hashlib import sha256
from uuid import uuid4

import pymysql
import pytest

from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url
from tests.simplification_baseline import wait_for, workload

from .controlled import CHAPTER, prepare_chapter
from .handover import candidate, inputs
from .test_mysql_budget import measured
from .test_mysql_submission import check_other_principals
from .test_owner_correction import call, feedback

pytestmark = pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL')


def stored(task_id):
    # 删除后 API 禁止查回。独立只读事务核对原回执及工具占用。
    url = isolated_mysql_url(os.environ[TARGET_ENV])
    with pymysql.connect(**url.translate_connect_args(username='user')) as db, db.cursor() as cursor:
        cursor.execute("SELECT status, target_removed, result, execution_progress->'$.chapter.budget_usage.tools' "
                       "FROM tasks WHERE id=%s", (task_id,))
        status, removed, result, tools = cursor.fetchone()
        return status, removed, json.loads(result or 'null'), int(tools or 0)


async def denied(endpoint, request, task):
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from tests.directing.test_access import Team
    from tests.directing.test_api import client_for

    engine = create_async_engine(isolated_mysql_url(os.environ[TARGET_ENV]))
    try:
        policy = Team()
        policy.user = 'admin'
        sessions = async_sessionmaker(engine, expire_on_commit=False)
        async with client_for(sessions, overrides=policy.overrides()) as client:
            assert (await client.post(endpoint, json=request)).status_code in (403, 404)
            assert (await client.get(task + '/result')).status_code in (403, 404)
    finally:
        await engine.dispose()


def decide(client, chapter):
    people = chapter['source_identities'] + [dict(id='again', name='阿旧', start=22, end=24,
                                                excerpt='阿旧', source='manual', mentioned_only=True)]
    change = dict(source='again', target='person-19', reason='两处阿旧指同一人')
    draft = dict(source_identities=people, identity_changes=[change])
    preview = client.post(CHAPTER + '/identity-preview', json=draft).raise_for_status().json()['data']
    change['confirmation'] = preview['confirmation']
    client.patch(CHAPTER, json=dict(draft, expected_basis_version=chapter['basis_version'])).raise_for_status()


@pytest.mark.parametrize('change,point', [
    (change, point)
    for change in ('manual', 'edit', 'cancel', 'delete', 'withdrawn', 'restore', 'exclude')
    for point in ('before-tool', 'followup', 'verified-2', 'chapter-committed')
] + [('readonly', 'verified-2')])
def test_chapter_race(point, change):
    adopted = point == 'chapter-committed'
    count = 1 if point in ('before-tool', 'followup') else 2
    replies = iter([(call('submit_events', request='initial', body=candidate(), final=False), 'tool_calls'),
                    (json.dumps({'done': True}), 'stop')])
    with workload(replies, provider_handler=measured, mysql=True) as (client, _, receipts, launch):
        def get(path):
            return client.get(path).raise_for_status().json()['data']

        basis = inputs(True)
        note = dict(id='manual', policy_version=2, excerpt='', text='交接章',
                    source_version=sha256(basis.raw_text.encode()).hexdigest())
        prepare_chapter(client, get, basis, note, True)
        initial = get(CHAPTER)
        request = dict(request_id=str(uuid4()))
        endpoint = CHAPTER + '/analysis/tasks'
        task_id = client.post(endpoint, json=request).raise_for_status().json()['data']['task_id']
        task = '/api/v1/film/tasks/' + task_id
        revoke = point == 'before-tool' and change == 'withdrawn'
        worker = launch(interrupt='withdraw-tool' if revoke else point)
        if point == 'before-tool':
            wait_for(worker, lambda: os.waitpid(worker.pid, os.WNOHANG | os.WUNTRACED)[0])
        else:
            assert worker.wait(timeout=45) == (82 if adopted else 81)
        assert len(receipts) == count
        if count == 2:
            assert feedback(receipts[1]['request'], 'submit_events')['complete']
        before = get(CHAPTER)
        original = get(task + '/result')
        if adopted:
            assert original['result']['adoption'] == dict(before=initial['basis_version'], after=before['basis_version'])
            assert original['result']['events'] == before['understanding']['events']
        else:
            assert before == initial and original['status'] == 'running'
        if change == 'manual':
            decide(client, before)
            assert get(CHAPTER)['manual_decisions'] != before['manual_decisions']
        if change == 'edit':
            client.patch(CHAPTER, json=dict(raw_text='新正文。', expected_basis_version=before['basis_version'])).raise_for_status()
        if change == 'exclude':
            hidden = dict(id='hide', category='剧情正文', start=8, end=22,
                          excerpt=basis.raw_text[8:22], exclude=['故事身份'])
            client.patch(CHAPTER, json=dict(source_classifications=[hidden],
                                            expected_basis_version=before['basis_version'])).raise_for_status()
            assert get(CHAPTER)['source_classifications'][0]['exclude'] == ['故事身份']
        if change == 'restore':
            record = get(CHAPTER + '/history')[1]
            assert record['raw_text'] == initial['raw_text']
            client.patch(CHAPTER, json=dict(restore_record_id=record['id'],
                                            expected_basis_version=before['basis_version'])).raise_for_status()
            restored = get(CHAPTER)
            assert restored['raw_text'] == initial['raw_text']
            assert not restored['source_identities'] and initial['source_identities']
            assert restored['basis_version'] != before['basis_version']
        if change == 'cancel':
            response = client.post(task + '/cancel', json={})
            assert response.is_success or (adopted and response.status_code == 409)
        if change == 'delete':
            client.delete(CHAPTER).raise_for_status()
        if change == 'readonly':
            asyncio.run(check_other_principals(request, task + '/result'))
            current = get(task + '/result')
            assert current['status'] == 'running' and current['task_id'] == task_id
            assert current['result'] == original['result']
        protected = None if change == 'delete' else get(CHAPTER)
        if point == 'before-tool':
            worker.send_signal(signal.SIGCONT)
        else:
            worker = launch(interrupt={'withdrawn': 'withdrawn', 'readonly': 'without-chapter-edit'}.get(change))
        if change == 'delete':
            wait_for(worker, lambda: stored(task_id)[0] in ('failed', 'cancelled', 'succeeded'))
            status, removed, data, tools = stored(task_id)
            assert removed and tools == int(point != 'before-tool')
            assert client.get(task + '/result').status_code == 404
            assert client.post(endpoint, json=request).status_code == 404 and client.get(CHAPTER).status_code == 404
            assert len(receipts) == count
            print(point, change, task_id, status, tools, count)
            if adopted:
                assert status == 'succeeded' and data['adoption'] == original['result']['adoption']
            else:
                assert status in ('failed', 'cancelled') and not (data or {}).get('applied')
            return
        if change == 'withdrawn':
            asyncio.run(denied(endpoint, request, task))
        wait_for(worker, lambda: get(task + '/status')['status'] in {'failed', 'cancelled', 'succeeded'})
        result = get(task + '/result')
        print(point, change, task_id, result['status'], result.get('error_code'), len(receipts))
        assert stored(task_id)[3] == int(point != 'before-tool')
        if adopted:
            assert result == original
        else:
            assert not (result['result'] or {}).get('applied')
            assert result['status'] in ('failed', 'cancelled')
            if change in ('withdrawn', 'readonly'):
                assert result['error_code'] == 'task_access_denied'
            if change == 'cancel':
                assert result['status'] == 'cancelled'
        replay = client.post(endpoint, json=request)
        assert replay.raise_for_status().json()['data']['task_id'] == task_id
        assert get(CHAPTER) == protected
        assert get(task + '/result') == result and len(receipts) == count
