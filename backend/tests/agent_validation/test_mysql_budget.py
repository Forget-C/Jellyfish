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


def from_source(raw, reply):
    """准备分类、身份或事实时，只允许根据实收原文作答。"""
    def respond(request):
        data = json.loads(request['messages'][-1]['content'])
        assert data.get('raw_text') == raw or data.get('units') == [dict(unit=1, text=raw)]
        return reply

    return respond


def submit(client, *, draft_id=None, **options):
    def get(path):
        return client.get(path).raise_for_status().json()['data']

    client.patch(CHAPTER, json=dict(raw_text=inputs().raw_text, source_identities=[], source_explanations=[],
                                  expected_basis_version=get(CHAPTER)['basis_version'])).raise_for_status()
    endpoint = CHAPTER + '/analysis/tasks'
    if draft_id:
        endpoint = '/api/v1/studio/chapters/drafts/analysis/tasks'
        options.update(project_id='project', chapter_id='chapter', draft_id=draft_id, raw_text=inputs().raw_text)
    accepted = client.post(endpoint, json=dict(request_id=str(uuid4()), **options))
    task = '/api/v1/film/tasks/' + accepted.raise_for_status().json()['data']['task_id']
    return task, get


@pytest.mark.parametrize('scope,reason', [('task', '任务工具次数已达上限'), ('operation', '操作总预算：工具次数已达上限')])
def test_last_tool(scope, reason):
    options = {'JELLYFISH_SOURCE_AGENT': '1', 'JELLYFISH_SOURCE_LIMITS': json.dumps({scope: {'tools': 1}})}
    calls = [dict(type='function', id=key, function=dict(name='search_source', arguments=json.dumps(dict(query=key))))
             for key in ('工程师', '林渡')]

    def locate(request):
        assert json.loads(request['messages'][1]['content'])['raw_text'] == inputs().raw_text
        return calls

    with workload(iter([(locate, 'tool_calls')]), worker_env=options, provider_handler=measured,
                  mysql=True) as (client, _, receipts, launch):
        task, get = submit(client)
        before = get(CHAPTER)
        worker = launch(interrupt='race')
        wait_for(worker, lambda: get(task + '/status')['status'] in {'failed', 'succeeded'})
        result = get(task + '/result')
        print(result)
        assert result['status'] == 'failed' and get(CHAPTER) == before
        assert result == get(task + '/result')
        assert len(receipts) == 1
        report = result['result']['budget']
        assert report['stop_reason'] == reason
        for layer in ('task', 'operation'):
            used = report[layer]['used']
            assert used['requests'] == used['tools'] == 1
            view = report[layer]
            assert view["remaining"]["tools"] == view["limits"]["tools"] - 1
            assert (view["remaining"]["tools"] == 0) == (layer == scope)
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


def test_extension_during_takeover():
    from .test_mysql_replay import race

    release = Event()

    def delayed(request):
        feedback = request['messages'][-1]
        assert feedback.get('tool_call_id') == 'method' and feedback['content']
        assert release.wait(50)
        return json.dumps(candidate(), ensure_ascii=False)

    options = {'JELLYFISH_SOURCE_AGENT': '1', 'JELLYFISH_SOURCE_LIMITS': '{"operation":{"requests":1}}'}
    call = dict(type='function', id='method', function=dict(name='load_source_method', arguments='{}'))
    rounds = iter([(from_source(inputs().raw_text, [call]), 'tool_calls'), (delayed, 'stop')])
    with workload(rounds, worker_env=options, provider_handler=measured, mysql=True) as (client, _, receipts, launch):
        task, get = submit(client, interactive=True)
        endpoint = CHAPTER + '/analysis/tasks'
        old = launch(interrupt='late')
        assert old.wait(timeout=30) == 82
        waiting = get(task + '/result')
        key = waiting['task_id']
        decision = dict(task_id=key, question_id=waiting['result']['pending']['id'], action='extend', amount=1)
        old = launch(interrupt='repeat-late')
        try:
            approvals = race(client, dict(request_id=str(uuid4()), decision=decision))
            accepted = [a.raise_for_status().json()['data'] for a in approvals]
            assert accepted[0] == accepted[1]
            wait_for(old, lambda: len(receipts) == 2)
            replay = client.post(endpoint, json=dict(request_id=str(uuid4()), decision=decision))
            assert replay.raise_for_status().json()['data'] == accepted[0]
            worker = launch()
            wait_for(worker, lambda: get(task + '/status')['status'] == 'failed')
            failed = get(task + '/result')
            assert failed['error_code'] == 'chapter_request_unknown'
            followup = dict(task_id=key, intent='retry')
            body = dict(request_id=str(uuid4()), followup=followup, interactive=True)
            assert client.post(endpoint, json=body).status_code == 409
            held = failed['result']['budget']
            stage = held['stages']['additional']
            assert stage['input_tokens'] is stage['output_tokens'] is None
            assert held['task']['remaining']['output'] == 0
            assert held['task']['decision']['output'] == 'verify'
            assert len(receipts) == 2
        finally:
            release.set()
        assert old.wait(timeout=15) == 83
        retry = client.post(endpoint, json=body).raise_for_status().json()['data']['task_id']
        path = '/api/v1/film/tasks/' + retry
        wait_for(worker, lambda: get(path + '/status')['stage'] == 'awaiting_source_answer')
        child = get(path + '/result')
        # 原额度已经用完。补核回执不允许采用迟到正文，也不自动追加。
        assert child['status'] == 'running' and child['result']['pending']['resource'] == 'requests'
        assert len(receipts) == 2
        assert not (get(CHAPTER)['understanding'] or {}).get('events')
        assert get(task + '/result')['result'] == failed['result']
        assert client.post(endpoint, json=body).raise_for_status().json()['data']['task_id'] == retry
        # 等待授权期间耗时继续增加，重放不得改变其余回执字段。
        replayed = get(path + '/result')
        assert replayed['elapsed_ms'] >= child['elapsed_ms']
        assert dict(replayed, elapsed_ms=child['elapsed_ms']) == child
        assert len(receipts) == 2
        for scope in ('task', 'operation'):
            pending = held[scope]
            final = child['result']['budget'][scope]
            limits = waiting['result']['budget'][scope]['limits']
            expected = dict(limits, requests=2) if scope == 'operation' else limits
            assert pending['limits'] == final['limits'] == expected
            assert pending['remaining']['requests'] == final['remaining']['requests'] == expected['requests'] - 2
            assert pending['reserved'] == pending['unknown']
            assert pending['reserved']['output'] == 65461 and pending['reserved']['input'] > 0
            assert final['reserved'] == final['unknown'] == dict(input=0, output=0)
            assert final['settled']['requests'] == 2
            for resource, reported in [('input', 240), ('output', 75)]:
                assert pending['settled'][resource] == reported
                assert final['settled'][resource] == 2 * reported
                released = final['released'][resource] - pending['released'][resource]
                assert released == pending['reserved'][resource] - reported
