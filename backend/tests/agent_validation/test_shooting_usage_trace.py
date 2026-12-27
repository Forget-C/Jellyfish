"""X-03 通过公开任务、回环实收与合成库补查逐笔归属。"""
from contextlib import closing
from functools import partial
from hashlib import sha256
from itertools import repeat
import json
import sqlite3
from threading import Event

import pytest

from .controlled import BACKEND, provider, wait_for, workload
from .shooting_baseline import TEXT, classify, stream_provider, submit


HIDDEN = dict(prompt_tokens=37, completion_tokens_details=dict(reasoning_tokens=23))


@pytest.mark.parametrize('case', [
    'actor-fallback', 'library', 'projects/project', 'bench', 'draft', 'bench-zero', 'bench-missing',
    'library/optimize', 'asset', 'draft-first',
])
def test_usage_trace(case):
    assert not (BACKEND / '.env').exists()
    variant = case
    case = case.split('-')[0] if case.startswith(('bench', 'draft')) else case
    kind = classify(case) if case != 'asset' else 'actor'
    timeout = case == 'projects/project'
    answer = '{"suggestions": [], "issues": ["缺少身高"]}'

    release = Event()

    def delayed(_):
        release.wait(160)
        return answer

    handler = partial(provider, usage=HIDDEN)
    if timeout:
        replies = repeat((delayed, 'stop'))
    elif case == 'actor-fallback':
        replies = iter([('', 400), (answer, 'stop')])
    elif case == 'asset':
        replies = repeat((answer, 'stop'))
    elif case.startswith('library'):
        replies = repeat((TEXT, 'stop'))
    else:
        usage = dict(prompt_tokens=37, completion_tokens=0) if variant == 'bench-zero' else HIDDEN
        reports = [usage]
        if variant == 'draft':
            reports.insert(0, dict(prompt_tokens=37, completion_tokens=17))
        if variant == 'draft-first':
            reports.append(HIDDEN)
        handler = partial(stream_provider, usage=None if variant == 'bench-missing' else reports)
        replies = case
    with workload(replies, provider_handler=handler) as (client, database, receipts, launch):
        def get(path):
            return client.get(path).raise_for_status().json()['data']

        if case == 'asset':
            actors = '/api/v1/studio/entities/actor'
            client.post(actors, json=dict(id='asset', name='人物')).raise_for_status()
            body = dict(request_id='asset', description=TEXT, context='当前资产')
            task = client.post(actors + '/asset/analysis/tasks', json=body).raise_for_status().json()['data']['task_id']
            read = '/api/v1/film/tasks/' + task + '/result'
        else:
            _, task, read = submit(client, get, case, kind)
        worker = launch()
        path = '/api/v1/film/tasks/' + task
        def finished():
            return get(path + '/status')['status'] in {'failed', 'succeeded'}

        try:
            if timeout:
                # Worker 的请求上限为 120 秒，沿用真实默认值。
                for _ in range(145):
                    if worker.poll() is not None or finished():
                        break
                    release.wait(1)
            wait_for(worker, finished)
        finally:
            release.set()
        result = get(path + '/result')
        get(read)
        with closing(sqlite3.connect(database)) as db:
            raw, = db.execute('SELECT execution_progress FROM tasks WHERE id=?', (task,)).fetchone()
        state = json.loads(raw)
        calls = state['calls']
        print(variant, task, result['status'], result.get('error_code'), len(receipts), result['usage'], calls)
        assert result['status'] == ('failed' if timeout or variant == 'draft-first' else 'succeeded')
        assert len(receipts) == len(calls) > 0
        requests = state.get('requests', calls)
        assert requests.keys() == calls.keys()
        assert {item['operation'] for item in requests.values()} == {task}
        digests = [sha256(json.dumps(row['request'], ensure_ascii=False, separators=(',', ':')).encode()).hexdigest()
                   for row in receipts]
        assert sorted(item['digest'] for item in requests.values()) == sorted(digests)
        if timeout:
            assert result['error_code'] == 'dispatch_unknown' and len(receipts) == 1
            call, = calls.values()
            assert call['status'] == 'unknown' and call['reserved']['output'] > 0
            return
        plan = result['usage']['plan']
        assert plan['requests'] == len(receipts)
        if variant == 'draft-first':
            assert len(receipts) == 1
        if variant == 'bench-missing':
            assert plan['estimated_output'] > 0 and plan['estimated_input'] > 0
        elif variant == 'bench-zero':
            assert plan['estimated_output'] == plan['output_tokens'] == 0
            assert next(iter(calls.values()))['settled']['output'] == 0
        else:
            assert plan['estimated_output'] == 0
            if case in ('draft', 'bench'):
                amounts = state['division']
                for layer in ('budget_usage', 'operation_usage'):
                    assert amounts[layer]['pending_output'] == receipts[-1]['request']['max_tokens'] > 0
                    assert amounts[layer]['pending_requests'] == 0
            for key, call in calls.items():
                if variant == 'draft' and call['digest'] == digests[0]:
                    assert call['settled']['output'] == 17
                    continue
                assert 'output' not in call['settled']
                if 'reserved' in call:
                    assert call['reserved']['output'] == requests[key]['output'] > 0
