import json
from uuid import uuid4

import pytest

from tests.simplification_baseline import BACKEND, workload, wait_for

from .controlled import CHAPTER, analyze, provider
from .handover import candidate, inputs


def test_budget_receipt():
    call = dict(type='function', id='read', function=dict(name='load_source_method', arguments='{}'))
    with analyze(inputs(True), candidate(), merge_owner=True, shared=True, rounds=[([call], 'tool_calls')]) as run:
        report = run.result['result']['budget']
        assert report['task']['limits'] == dict(requests=3, seconds=180, tools=16, corrections=2,
                                                input=1048576, output=65536)
        assert report['task']['used']['requests'] == report['operation']['used']['requests'] == 2
        assert report['operation']['used']['tools'] == 1
        assert report['task']['remaining']['requests'] == 1
        assert report['stages']['initial']['estimated_input'] > 0
        assert report['stages']['tool']['estimated_output'] > 0
        assert report['stages']['tool']['input_tokens'] is None


@pytest.mark.parametrize('scope, key, value, expected, reason', [
    ('task', 'requests', 99, 3, '任务模型请求次数已达上限'),
    ('operation', 'requests', 1, 1, '操作总预算：模型请求次数已达上限'),
    ('task', 'tools', 1, 2, '任务工具次数已达上限'),
    ('operation', 'tools', 1, 2, '操作总预算：工具次数已达上限'),
    ('task', 'input', 1, 0, '任务输入 Token 额度不足'),
    ('operation', 'input', 1, 0, '操作总预算：输入 Token 额度不足'),
    ('task', 'output', 0, 0, '任务输出 Token 额度已用尽'),
    ('operation', 'output', 0, 0, '操作总预算：输出 Token 额度已用尽'),
    ('task', 'seconds', 0, 0, '任务执行时间已达上限'),
    ('operation', 'seconds', 0, 0, '操作总预算：执行时间已达上限'),
])
def test_limits(scope, key, value, expected, reason):
    report, receipts = exercise({scope: {key: value}}, expected, reason)
    if key == 'input':
        assert report['unprocessed'] == [[0, 46]]
        assert report[scope]['remaining']['input'] == 1
    if key == 'tools':
        assert report['operation']['used']['tools'] == report['task']['used']['tools'] == 1
    if key == 'requests' and scope == 'task':
        assert report['task']['used']['tools'] == 3
    if receipts:
        assert 'operation' in receipts[0]['request']['messages'][0]['content']


def test_settlement():
    report, receipts = exercise({'operation': {'output': 150}}, 2, '操作总预算：输出 Token 额度已用尽',
                                simulated=dict(prompt_tokens=240, completion_tokens=75, total_tokens=315))
    assert [r['request'].get('max_completion_tokens', r['request'].get('max_tokens')) for r in receipts] == [150, 75]
    for scope in ('task', 'operation'):
        assert report[scope]['used']['input'] == 480
        assert report[scope]['used']['output'] == 150
    assert report['stages']['tool']['output_tokens'] == 75


def test_parallel_tools():
    report, _ = exercise({'operation': {'tools': 1}}, 1, '操作总预算：工具次数已达上限', parallel=True)
    assert report['operation']['used']['tools'] == report['task']['used']['tools'] == 1


def exercise(limits, expected, reason, *, simulated=None, parallel=False):
    assert not (BACKEND / '.env').exists(), '须在无 backend/.env 的干净工作树运行'
    options = {'JELLYFISH_SOURCE_AGENT': '1', 'JELLYFISH_SOURCE_LIMITS': json.dumps(limits)}
    rounds = [([dict(type='function', id=f'call{i}', function=dict(name='load_source_method', arguments='{}'))],
               'tool_calls') for i in range(4)]

    if parallel:
        rounds[0][0].append(rounds[1][0][0])

    def loopback(receipts, case):
        return provider(receipts, case, usage=simulated)

    with workload(iter(rounds), worker_env=options, provider_handler=loopback) as (client, _, receipts, launch):
        def get(path):
            return client.get(path).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=inputs().raw_text, source_identities=[], source_explanations=[],
                                      expected_basis_version=get(CHAPTER)['basis_version'])).raise_for_status()
        worker = launch()
        accepted = client.post(CHAPTER + '/analysis/tasks', json=dict(request_id=str(uuid4())))
        task = '/api/v1/film/tasks/' + accepted.raise_for_status().json()['data']['task_id']
        wait_for(worker, lambda: get(task + '/status')['status'] in {'failed', 'succeeded'})
        result = get(task + '/result')
        print(result, len(receipts))
        assert result['status'] == 'failed'
        assert len(receipts) == expected
        report = result['result']['budget']
        assert report['stop_reason'] == reason
        assert report['task']['used']['requests'] == report['operation']['used']['requests'] == expected
        assert get(task + '/result') == result
        assert not (get(CHAPTER)['understanding'] or {}).get('analyzed')
        return report, receipts


def test_unverified_usage():
    with analyze(inputs(), candidate(), shared=True, delivery='error') as run:
        report = run.result['result']['budget']
        assert report['stages']['initial']['unavailable'] == 1
        assert run.result['error_code'] == 'submission_failed'
        assert report['pending_output'] == 0
        assert report['task']['used']['output'] == report['operation']['used']['output'] == report['pending_output']
