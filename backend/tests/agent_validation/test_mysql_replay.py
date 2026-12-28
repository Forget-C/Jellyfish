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


def race(client, body, other=None):
    def post(item):
        return client.post(CHAPTER + '/analysis/tasks', json=item)

    return concurrent(lambda: post(body), lambda: post(other or body))


def concurrent(first, second):
    gate = Barrier(2, timeout=10)

    def run(operation):
        gate.wait()
        return operation()

    with ThreadPoolExecutor(2) as pool:
        pending = [pool.submit(run, item) for item in (first, second)]
        return [future.result() for future in pending]


@pytest.mark.parametrize('mode', ['same', 'lost', 'conflict'])
def test_replay(mode):
    calls = [call('submit_events', key, request='one', body=candidate())[0] for key in ('first', 'second')]
    if mode == 'conflict':
        calls[1] = call('submit_events', 'second', request='one', body={})[0]
    rounds = [(calls, 'tool_calls'), ('{"done":true}', 'stop')]
    if mode == 'lost':
        rounds.insert(0, (call('submit_events', 'original', request='one', body=candidate()), 'tool_calls'))
    with workload(iter(rounds), worker_env={},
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
        assert client.post(endpoint, json=body).json()['data']['task_id'] == ids[0]
        assert get(task + '/result') == result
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


@pytest.mark.parametrize('action', ['answer', 'extend', 'resolved', 'stale', 'cancel'])
def test_decision_replay(action):
    from .test_decision import exercise
    exercise(action, race=race)


@pytest.mark.parametrize('mode', ['partial', 'opposite', 'reject-first'])
def test_contested_extension(mode):
    from .test_mysql_budget import submit
    from .test_first_read import call as search
    from .mysql_decisions import ordered_posts

    env = {
           'tighten': '{"task":{"requests":1},"operation":{"requests":1}}'}
    rounds = [([search('first', query='工程师')], 'tool_calls'), (json.dumps(candidate()), 'stop')]
    with workload(iter(rounds), worker_env=env, provider_handler=measured, mysql=True) as (client, _, receipts, launch):
        task, get = submit(client, interactive=True)
        worker = launch()
        wait_for(worker, lambda: get(task + '/status')['stage'] in ('awaiting_source_answer', 'finished'))
        pending = get(task + '/result')['result']['pending']
        key = task.split('/')[-1]
        endpoint = CHAPTER + '/analysis/tasks'

        def body(item, action='extend', **options):
            return dict(request_id=str(uuid4()), decision=dict(task_id=key, question_id=item['id'],
                                                              action=action, **options))

        grants = pending['increments']
        first = body(pending, increments=grants[:1] if mode == 'partial' else grants)
        other = first if mode == 'partial' else body(pending, 'reject')
        lock = ("SELECT id FROM chapters WHERE id=%s FOR UPDATE", "chapter")
        before = get(task + '/result')['result']
        if mode == 'partial':
            for change in [dict(resource='tools'), dict(amount=grants[0]['amount'] + 1)]:
                invalid = body(pending, increments=[grants[0] | change])
                assert client.post(endpoint, json=invalid).status_code == 422
            assert get(task + '/result')['result'] == before
        if mode == 'reject-first':
            responses = ordered_posts(client, lock, endpoint, [other, first])[::-1]
        else:
            responses = ordered_posts(client, lock, endpoint, [first, other])
        assert responses[0].is_success == (mode != 'reject-first')
        assert sorted(r.status_code for r in responses) == ([201, 201] if mode == 'partial' else [201, 409])
        accepted = next(r for r in responses if r.is_success).json()['data']
        assert accepted['task_id'] == key
        if mode == 'partial':
            assert responses[1].json()['data'] == accepted
            partial = get(task + '/result')['result']
            assert len(partial['decisions']) == 1
            for scope in ('task', 'operation'):
                limits = before['budget'][scope]['limits']
                assert limits['requests'] == 1
                assert partial['budget'][scope]['limits'] == dict(
                    limits, requests=2 if scope == grants[0]['scope'] else 1)
            remaining = partial['pending']
            assert remaining['id'] != pending['id'] and remaining['increments'] == grants[1:]
            assert len(receipts) == 1
            assert client.post(endpoint, json=body(pending, 'reject')).status_code == 409
            repeated, completed = ordered_posts(client, lock, endpoint, [
                first, body(remaining, increments=grants[1:])])
            assert repeated.json()['data'] == accepted
            completed.raise_for_status()
        wait_for(worker, lambda: get(task + '/status')['stage'] == 'finished')
        final = get(task + '/result')
        approved = responses[0].is_success
        assert client.post(endpoint, json=first if approved else other).json()['data'] == accepted
        assert len(receipts) == (2 if approved else 1)
        for scope in ('task', 'operation'):
            view = final['result']['budget'][scope]
            assert view['limits']['requests'] == view['used']['requests'] == len(receipts)
            assert view['used']['output'] == 75 * len(receipts)
        if approved:
            assert final['result']['events'] == get(CHAPTER)['understanding']['events']
        else:
            assert not (get(CHAPTER)['understanding'] or {}).get('events')


def test_cancel_during_invalidation():
    from .test_mysql_budget import submit

    env = {'tighten': '{"operation":{"requests":1}}'}
    rounds = [(call('load_source_method', 'first'), 'tool_calls')]
    with workload(iter(rounds), worker_env=env, provider_handler=measured, mysql=True) as (client, _, receipts, launch):
        task, get = submit(client, interactive=True)
        worker = launch()
        wait_for(worker, lambda: get(task + '/status')['stage'] in ('awaiting_source_answer', 'finished'))
        pending = get(task + '/result')['result']['pending']
        change = dict(raw_text='新版原文', source_identities=[], source_explanations=[],
                      expected_basis_version=get(CHAPTER)['basis_version'])
        saved, cancelled = concurrent(
            lambda: client.patch(CHAPTER, json=change),
            lambda: client.post(task + '/cancel', json=dict(reason='撤回授权')),
        )
        saved.raise_for_status()
        cancelled.raise_for_status()
        assert get(task + '/status')['status'] in ('failed', 'cancelled')
        decision = dict(task_id=task.split('/')[-1], question_id=pending['id'], action='extend', amount=1)
        assert [r.status_code for r in race(client, dict(request_id=str(uuid4()), decision=decision))] == [409, 409]
        assert get(CHAPTER)['raw_text'] == '新版原文' and len(receipts) == 1
