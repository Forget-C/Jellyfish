"""每一组使用独立空库。实收身份请求后再改变章节或取消。"""
import asyncio
from concurrent.futures import ThreadPoolExecutor
import json
import os
from threading import Event
from uuid import uuid4

import pytest

from tests.chapter_write_gate import wait_for_pair
from tests.isolated_mysql import TARGET_ENV
from tests.simplification_baseline import wait_for, workload

from .controlled import CHAPTER
from .test_mysql_budget import measured

pytestmark = pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL')


def concurrent_admission(submit):
    pending = []
    with ThreadPoolExecutor(max_workers=2) as pool:
        def start(step):
            if step != 2:
                pending.append(pool.submit(submit))

        asyncio.run(wait_for_pair(os.environ[TARGET_ENV], 'chapter', start))
        first, second = (future.result() for future in pending)
    assert first['task_id'] == second['task_id']
    assert sorted([first['reused'], second['reused']]) == [False, True]
    return first


@pytest.mark.parametrize('action', ['control', 'duplicate', 'restore', 'cancel', 'manual'])
def test_identity_delivery(action):
    arrived, release = Event(), Event()

    def answer(_request):
        arrived.set()
        assert release.wait(30)
        return json.dumps(dict(identities=[dict(name='林渡', unit=1, excerpt='林渡',
                                               attributes=dict(kind='person'), reason='坐着')]))

    with workload(iter([(answer, 'stop')]), mysql=True, provider_handler=measured,
                  worker_env={'JELLYFISH_SOURCE_AGENT': '1'}) as (client, _, receipts, launch):
        def read(path=CHAPTER):
            return client.get(path).raise_for_status().json()['data']

        def save(**values):
            body = dict(expected_basis_version=read()['basis_version'], request_id=str(uuid4()), **values)
            saved = client.patch(CHAPTER, json=body).raise_for_status().json()['data']
            assert read(CHAPTER + '/receipts/' + body['request_id']) == saved
            current = read()
            assert current['basis_version'] == saved['basis_version']
            return current

        history = CHAPTER + '/history'
        save(raw_text='原来的稿子。')
        original = read(history)[0]
        current = save(raw_text='林渡坐着。')
        endpoint = CHAPTER + '/analysis/tasks'
        body = dict(request_id=str(uuid4()), scope='identity_reading', basis_version=current['basis_version'])

        def submit():
            return client.post(endpoint, json=body, timeout=15).raise_for_status().json()['data']

        accepted = submit() if action == 'control' else concurrent_admission(submit)
        task = '/api/v1/film/tasks/' + accepted['task_id']
        assert client.post(endpoint, json=dict(body, suggestion='另作分析')).status_code == 409
        worker = launch()
        try:
            assert arrived.wait(25)
            assert read(task + '/status')['status'] == 'running'
            assert read() == current
            if action == 'restore':
                current = save(restore_record_id=original['id'])
                assert current['raw_text'] == original['raw_text']
            if action == 'manual':
                manual = dict(id='lin', name='林渡', start=0, end=2, excerpt='林渡', source='manual', mentioned_only=False)
                current = save(source_identities=[manual])
                assert current['source_identities'][0]['id'] == 'lin'
            if action == 'cancel':
                stop = client.post(task + '/cancel', json={}).raise_for_status().json()['data']
                assert stop['cancel_requested']
            before = read(history)
        finally:
            release.set()
        wait_for(worker, lambda: read(task + '/status')['status'] in {'succeeded', 'cancelled', 'failed'})
        result = read(task + '/result')
        assert result['status'] == ('cancelled' if action == 'cancel' else 'succeeded'), result
        replay = submit()
        assert replay['reused'] and replay['task_id'] == accepted['task_id']
        assert read(task + '/result') == result
        assert read(history) == before
        assert len(receipts) == 1 and receipts[0]['http'] == 200
        assert '林渡坐着' in receipts[0]['request']['messages'][-1]['content']
        if action in ('control', 'duplicate'):
            assert result['result']['applied']
            identity = read()['understanding']['identity_reading']
            assert identity == result['result']['identity_reading']
            assert [row['name'] for row in identity['identities']] == ['林渡']
            saved = save()
            assert saved['understanding']['identity_reading'] == identity
            assert read(history)[1:] == before
        else:
            assert read() == current
            if action != 'cancel':
                assert not result['result']['applied']
                assert '依据' in result['result']['not_applied_reason']
        for layer in ('task', 'operation'):
            view = result['result']['budget'][layer]
            assert not any(view['reserved'].values())
            used = view['used']
            assert (used['requests'], used['input'], used['output']) == (1, 240, 75)
