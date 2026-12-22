"""通过公开回执、实收工具反馈与正式章节核对并发重放。"""
from concurrent.futures import ThreadPoolExecutor
import json
import os
from threading import Barrier
from uuid import uuid4

import pytest

from tests.isolated_mysql import TARGET_ENV
from tests.simplification_baseline import workload, wait_for
from .controlled import CHAPTER
from .handover import candidate, inputs
from .test_batches import call
from .test_mysql_budget import measured

pytestmark = pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL')


def race(client, body):
    gate = Barrier(2, timeout=10)

    def post():
        gate.wait()
        return client.post(CHAPTER + '/analysis/tasks', json=body)

    with ThreadPoolExecutor(2) as pool:
        pending = [pool.submit(post) for _ in range(2)]
        return [future.result() for future in pending]


@pytest.mark.parametrize('mode', ['same', 'lost', 'conflict'])
def test_replay(mode):
    calls = [call('submit_events', key, request='one', body=candidate())[0] for key in ('first', 'second')]
    if mode == 'conflict':
        calls[1] = call('submit_events', 'second', request='one', body={})[0]
    rounds = [(calls, 'tool_calls'), ('{"done":true}', 'stop')]
    if mode == 'lost':
        rounds.insert(0, (call('submit_events', 'original', request='one', body=candidate()), 'tool_calls'))
    with workload(iter(rounds), worker_env={'JELLYFISH_SOURCE_AGENT': '1'},
                  provider_handler=measured, mysql=True) as (client, _, receipts, launch):
        def get(path):
            return client.get(path).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=inputs().raw_text, source_identities=[], source_explanations=[],
                                      expected_basis_version=get(CHAPTER)['basis_version'])).raise_for_status()
        endpoint = CHAPTER + '/analysis/tasks'
        body = dict(request_id=str(uuid4()))
        responses = race(client, body)
        ids = [r.raise_for_status().json()['data']['task_id'] for r in responses]
        assert ids[0] == ids[1] == client.post(endpoint, json=body).json()['data']['task_id']
        assert client.post(endpoint, json=dict(body, scope='full')).status_code == 409
        task = '/api/v1/film/tasks/' + ids[0]
        if mode == 'lost':
            assert launch(interrupt='followup').wait(timeout=35) == 81
            assert len(receipts) == 1
        worker = launch(interrupt='submission')
        wait_for(worker, lambda: get(task + '/status')['status'] in {'failed', 'succeeded'})
        result = get(task + '/result')
        if mode == 'conflict':
            assert result['status'] == 'failed' and '工具不可用' in result['error']
            assert len(receipts) == 1 and not (get(CHAPTER)['understanding'] or {}).get('events')
            return
        assert result['status'] == 'succeeded', result
        assert len(receipts) == (3 if mode == 'lost' else 2)
        first, second = [json.loads(m['content']) for m in receipts[-1]['request']['messages']
                         if m.get('tool_call_id') in {'first', 'second'}]
        assert first == second and first['complete']
        if mode == 'lost':
            assert first == json.loads(receipts[1]['request']['messages'][-1]['content'])
        used = result['result']['budget']['operation']['used']
        assert (used['tools'], used['requests'], used['output']) == (1, len(receipts), 75 * len(receipts))
        assert len(get(CHAPTER)['understanding']['events']) == 3


@pytest.mark.parametrize('action', ['answer', 'extend'])
def test_decision_replay(action):
    from .test_decision import exercise
    exercise(action, race=race)
