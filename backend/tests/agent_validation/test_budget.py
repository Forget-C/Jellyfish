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
        accepted = report['accepted']
        assert accepted['project_id'] == 'project' and accepted['target_id'] == 'chapter'
        assert accepted['ranges'] == [[0, 46]]
        assert accepted['model_name'] == 'gpt-4o' and accepted['interactive'] is False
        assert accepted['limits']['task'] == report['task']['limits']
        assert report['task']['limits'] == dict(requests=3, seconds=180, tools=16, corrections=2,
                                                input=1048576, output=65536)
        assert report['task']['used']['requests'] == report['operation']['used']['requests'] == 2
        assert report['operation']['used']['tools'] == 1
        assert report['task']['remaining']['requests'] == 1
        assert report['stages']['initial']['estimated_input'] > 0
        assert report['stages']['tool']['estimated_output'] > 0
        assert report['stages']['tool']['input_tokens'] is None


@pytest.mark.parametrize('scope, key, value, expected, reason', [
    ('task', 'requests', 99, 3, '工具结果没有后续读取额度：任务请求缺口1'),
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
        # 第三笔已送达，工具无后续读取额度，拦截在工具执行前。
        assert report['task']['used']['tools'] == report['operation']['used']['tools'] == 2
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
    for layer in ('task', 'operation'):
        assert report[layer]['settled']['output'] == 150
        assert report[layer]['reserved']['output'] == 0
        assert report[layer]['released']['output'] == 75
    for receipt, remaining in zip(receipts, (150, 75), strict=True):
        assert receipt['response']['usage'] == dict(prompt_tokens=240, completion_tokens=75, total_tokens=315)
        content = receipt['request']['messages'][0]['content']
        view = json.JSONDecoder().raw_decode(content[content.index('{"task":'):])[0]
        assert view['operation']['remaining']['output'] == remaining
        assert view['task']['settled']['output'] == 150 - remaining


def test_parallel_tools():
    report, _ = exercise({'operation': {'tools': 1}}, 1, '操作总预算：工具次数已达上限', parallel=True)
    assert report['operation']['used']['tools'] == report['task']['used']['tools'] == 1


def exercise(limits, expected, reason, *, simulated=None, parallel=False, mysql=False):
    assert not (BACKEND / '.env').exists(), '须在无 backend/.env 的干净工作树运行'
    options = {'tighten': json.dumps(limits)}
    # 连续空查会先触发停滞。用一次有回执的无效提交分隔工具查询，单独验证累计额度。
    calls = [('load_source_method', {}), ('submit_events', {'request': 'incomplete', 'body': {}}),
             ('event_progress', {}), ('search_source', {'query': '林渡'})]
    rounds = [([dict(type='function', id=f'call{i}', function=dict(name=name, arguments=json.dumps(args)))],
               'tool_calls') for i, (name, args) in enumerate(calls)]

    if parallel:
        rounds[0][0].append(rounds[2][0][0])

    def loopback(receipts, case):
        return provider(receipts, case, usage=simulated)

    with workload(iter(rounds), worker_env=options, provider_handler=loopback, mysql=mysql) as (client, _, receipts, launch):
        def get(path):
            return client.get(path).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=inputs().raw_text, source_identities=[], source_explanations=[],
                                      expected_basis_version=get(CHAPTER)['basis_version'])).raise_for_status()
        worker = launch()
        accepted = client.post(CHAPTER + '/analysis/tasks', json=dict(request_id=str(uuid4())))
        task = '/api/v1/film/tasks/' + accepted.raise_for_status().json()['data']['task_id']
        wait_for(worker, lambda: get(task + '/status')['status'] in {'failed', 'succeeded'})
        result = get(task + '/result')
        print(result, len(receipts), '真实提供方实报未采集，回环模拟用量', simulated,
              '未提供用量时仅按阶段估算，缺失计量为 null')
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


def test_accepted_model_and_followup_capability():
    """改默认模型不改已受理请求，首个响应期间停用工具能力则不再发送。"""
    from .test_admission import MODEL, submit, execute

    assert not (BACKEND / '.env').exists()

    def disable_tools(_request):
        client.patch(MODEL, json=dict(capability_profile=dict(tool_results=False))).raise_for_status()
        return [dict(type='function', id='read', function=dict(name='load_source_method', arguments='{}'))]

    options = {'tighten': '{"task":{"requests":2}}'}
    with workload(iter([(disable_tools, 'tool_calls')]), worker_env=options,
                  provider_handler=provider) as (client, _, receipts, launch):
        version = client.get(CHAPTER).raise_for_status().json()['data']['basis_version']
        client.patch(CHAPTER, json=dict(raw_text=inputs().raw_text, expected_basis_version=version)).raise_for_status()
        client.patch(MODEL, json=dict(params=dict(temperature=0.3))).raise_for_status()
        accepted = submit(client)
        accepted.raise_for_status()
        client.post('/api/v1/llm/models', json=dict(id='other', name='other', category='text',
                                                    provider_id='provider')).raise_for_status()
        client.put('/api/v1/llm/model-settings', json=dict(default_text_model_id='other')).raise_for_status()
        client.patch(MODEL, json=dict(params=dict(temperature=0.8))).raise_for_status()
        result = execute(client, launch(), accepted)
        assert result['error_code'] == 'chapter_model_changed' and '工具结果' in result['error']
        receipt, = receipts
        assert receipt['request']['temperature'] == 0.3 and receipt['request']['model'] == 'gpt-4o'
        basis = result['result']['budget']['accepted']
        assert basis['parameters']['temperature'] == 0.3 and basis['limits']['task']['requests'] == 2
        chapter = client.get(CHAPTER).raise_for_status().json()['data']
        assert not (chapter['understanding'] or {}).get('analyzed')


def test_method_feedback_exceeds_remaining_input():
    report, receipts = exercise({'task': {'input': 43000}}, 1, '章节查证请求未获准：exhausted')
    request = receipts[0]['request']
    assert request['tools'] and 'event-reading@1.0.0' in request['messages'][0]['content']
    for scope in ('task', 'operation'):
        assert report[scope]['used']['tools'] == 1
