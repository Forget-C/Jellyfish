"""Each selected case requires its own empty loopback MySQL database."""
import json
import os
from threading import Event
from uuid import uuid4

import pytest

from tests.isolated_mysql import TARGET_ENV
from tests.simplification_baseline import workload, wait_for

from .controlled import CHAPTER, provider
from .handover import candidate, inputs

pytestmark = pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL')


def measured(receipts, case):
    return provider(receipts, case, usage=dict(prompt_tokens=240, completion_tokens=75, total_tokens=315))


def submit(client):
    def get(path):
        return client.get(path).raise_for_status().json()['data']

    client.patch(CHAPTER, json=dict(raw_text=inputs().raw_text, source_identities=[], source_explanations=[],
                                  expected_basis_version=get(CHAPTER)['basis_version'])).raise_for_status()
    accepted = client.post(CHAPTER + '/analysis/tasks', json=dict(request_id=str(uuid4())))
    task = '/api/v1/film/tasks/' + accepted.raise_for_status().json()['data']['task_id']
    return task, get


@pytest.mark.parametrize('scope,reason', [('task', '任务工具次数已达上限'), ('operation', '操作总预算：工具次数已达上限')])
def test_last_tool(scope, reason):
    options = {'JELLYFISH_SOURCE_AGENT': '1', 'JELLYFISH_SOURCE_LIMITS': json.dumps({scope: {'tools': 1}})}
    calls = [dict(type='function', id=key, function=dict(name='search_source', arguments=json.dumps(dict(query=key))))
             for key in ('工程师', '林渡')]
    with workload(iter([(calls, 'tool_calls')]), worker_env=options, provider_handler=measured,
                  mysql=True) as (client, _, receipts, launch):
        task, get = submit(client)
        worker = launch(interrupt='race')
        wait_for(worker, lambda: get(task + '/status')['status'] in {'failed', 'succeeded'})
        result = get(task + '/result')
        print(result)
        assert result == get(task + '/result')
        assert len(receipts) == 1
        report = result['result']['budget']
        assert report['stop_reason'] == reason
        for layer in ('task', 'operation'):
            used = report[layer]['used']
            assert used['requests'] == used['tools'] == 1
            assert (used['input'], used['output'], used['corrections']) == (240, 75, 0)
            assert 0 < used['seconds'] <= report[layer]['limits']['seconds']
        assert report['pending_output'] == 0
        assert report['search_results'] == ['完整']


@pytest.mark.parametrize('point', ['followup', 'settled', 'inflight'])
def test_search_restart(point):
    release = Event()

    def answer(_request):
        if point == 'inflight':
            release.wait(35)
        return json.dumps(candidate(), ensure_ascii=False)

    limits = {'operation': {'requests': 2, 'tools': 1, 'output': 150}}
    options = {'JELLYFISH_SOURCE_AGENT': '1', 'JELLYFISH_SOURCE_LIMITS': json.dumps(limits)}
    call = dict(type='function', id='read', function=dict(name='search_source', arguments=json.dumps(dict(query='林渡'))))
    with workload(iter([([call], 'tool_calls'), (answer, 'stop')]), worker_env=options,
                  provider_handler=measured, mysql=True) as (client, _, receipts, launch):
        task, get = submit(client)
        if point != 'inflight':
            assert launch(interrupt=point).wait(timeout=35) == 81
            assert len(receipts) == (1 if point == 'followup' else 2)
        else:
            worker = launch()
            try:
                wait_for(worker, lambda: len(receipts) == 2)
                worker.kill()
                worker.wait(timeout=10)
            finally:
                release.set()
        worker = launch()
        wait_for(worker, lambda: get(task + '/status')['status'] in {'failed', 'succeeded'})
        result = get(task + '/result')
        print(result)
        assert result == get(task + '/result')
        assert len(receipts) == 2
        assert json.loads(receipts[1]['request']['messages'][-1]['content'])['status'] == '完整'
        assert [r['request'].get('max_completion_tokens', r['request'].get('max_tokens')) for r in receipts] == [150, 75]
        report = result['result']['budget']
        assert report['search_results'] == ['完整']
        for layer in ('task', 'operation'):
            used = report[layer]['used']
            assert (used['requests'], used['tools'], used['output']) == (2, 1, 150)
            assert used['input'] == 480 if point != 'inflight' else used['input'] > 240
        if point != 'inflight':
            assert result['status'] == 'succeeded'
            assert report['pending_output'] == 0
        else:
            assert result['error_code'] == 'chapter_request_unknown'
            assert report['pending_output'] == 75
