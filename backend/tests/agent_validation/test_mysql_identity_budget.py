"""独立 MySQL，每组空库。合成操作在受理时关联两份草稿。"""
import json
import os
from uuid import uuid4

import pytest

from tests.isolated_mysql import TARGET_ENV
from tests.simplification_baseline import wait_for, workload
from .controlled import CHAPTER
from .test_identity_corrections import correction_sample
from .test_mysql_budget import measured

pytestmark = pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL')


@pytest.mark.parametrize('mode', ['control', 'round', 'split', 'requests'])
def test_shared_identity(mode):
    raw, replies = correction_sample('limit')
    limits = {'operation': {'requests': 1}} if mode == 'requests' else {}
    options = {'JELLYFISH_SOURCE_AGENT': '1', 'JELLYFISH_SOURCE_LIMITS': json.dumps(limits)}

    def answer(request):
        payload = json.loads(request['messages'][-1]['content'])
        if 'raw_text' in payload:
            return json.dumps(dict(classifications=[dict(excerpt=raw, category='剧情正文')]))
        if mode == 'requests':
            return json.dumps(dict(identities=json.loads(replies[0][0])['identities']))
        if 'correction' not in payload:
            return replies[0][0]
        return replies[2 if payload['comparisons'] else 1][0]

    with workload(iter([(answer, 'stop')] * 6), worker_env=options, provider_handler=measured, mysql=True,
                  candidate_requests=3, variant='C', shared_drafts=True) as (client, _, receipts, launch):
        def get(path):
            return client.get(path).raise_for_status().json()['data']

        before = get(CHAPTER)
        tasks = []
        scopes = ['identity_reading']
        if mode != 'control':
            scopes.append('classification' if mode == 'requests' else 'identity_reading')
        endpoint = '/api/v1/studio/chapters/drafts/analysis/tasks'
        for scope in scopes:
            request = dict(project_id='project', chapter_id='chapter', draft_id=str(uuid4()),
                           raw_text=raw, request_id=str(uuid4()), scope=scope)
            response = client.post(endpoint, json=request)
            tasks.append('/api/v1/film/tasks/' + response.raise_for_status().json()['data']['task_id'])
        worker = launch(interrupt=None if mode == 'control' else 'shared-' + mode)
        wait_for(worker, lambda: all(get(path + '/status')['status'] in ('failed', 'succeeded') for path in tasks))
        results = [get(path + '/result') for path in tasks]
        winner, = [item['result'] for item in results if item['status'] == 'succeeded']
        expected = {'control': 3, 'round': 4, 'split': 4, 'requests': 1}[mode]
        assert len(receipts) == expected
        assert get(CHAPTER) == before
        assert results == [get(path + '/result') for path in tasks]
        failures = [item['error'] for item in results if item['status'] == 'failed']
        if mode == 'requests':
            assert failures == ['操作总预算：模型请求次数已达上限']
            if 'raw_text' in json.loads(receipts[0]['request']['messages'][-1]['content']):
                assert winner['classifications'][0]['excerpt'] == raw
            else:
                assert len(winner['identity_reading']['identities']) == 5
        else:
            assert failures == (['身份阶段已达两轮修正上限'] if mode != 'control' else [])
            if mode == 'split':
                assert all(item['result']['budget']['task']['used']['corrections'] == 1 for item in results)
            reading = winner['identity_reading']
            assert reading['rounds_used'] == 2 and reading['end_reason'] == 'round_limit'
            assert sum('correction' in json.loads(r['request']['messages'][-1]['content']) for r in receipts) == 2
        for receipt in receipts:
            assert receipt['response']['usage'] == dict(prompt_tokens=240, completion_tokens=75, total_tokens=315)
            request = receipt['request']
            assert 75 <= request.get('max_completion_tokens', request.get('max_tokens')) <= 65536
        views = [item['result']['budget']['task'] for item in results]
        operation = winner['budget']['operation']
        for key in ('requests', 'input', 'output', 'corrections'):
            assert sum(view['used'][key] for view in views) == operation['used'][key]
        assert operation['used']['requests'] == expected
        assert operation['used']['corrections'] == (0 if mode == 'requests' else 2)
        for view in [*views, operation]:
            used = view['used']
            assert used == view['settled'] and not any(view['reserved'].values())
            assert 0 < used['seconds'] <= view['limits']['seconds']
            assert (used['input'], used['output']) == (240 * used['requests'], 75 * used['requests'])
            for key in used:
                assert view['remaining'][key] == pytest.approx(view['limits'][key] - used[key])


@pytest.mark.parametrize('mode', ['extend', 'limit', 'resume', 'new', 'adopted', 'budget', 'capacity', 'retry', 'unknown'])
def test_identity_restart(mode):
    from .test_identity_batches import check_batch_gap
    from .test_identity_corrections import check_stage_end
    from .test_identity_inquiry import check_inquiry

    if mode in ('extend', 'limit', 'resume'):
        check_stage_end(mode, mysql=True, handler=measured)
    elif mode in ('new', 'adopted', 'budget'):
        check_inquiry(mode, mysql=True, handler=measured)
    else:
        check_batch_gap(mode, mysql=True, handler=measured)


def test_retry_against_lookup():
    """分类被拒后重试，与已取得查证结果的身份修正争同一操作最后一次请求。"""
    raw, replies = correction_sample('tool')
    options = {'JELLYFISH_SOURCE_AGENT': '1', 'JELLYFISH_SOURCE_LIMITS': '{"operation":{"requests":4}}'}

    def last(request):
        if request['messages'][-1]['role'] == 'tool':
            assert '黑衣人就是林渡' in request['messages'][-1]['content']
            return replies[-1][0]
        return json.dumps(dict(classifications=[dict(excerpt=raw, category='剧情正文')]))

    rounds = [(None, 429), *replies[:2], (last, 'stop')]
    with workload(iter(rounds), worker_env=options, provider_handler=measured, mysql=True,
                  candidate_requests=3, variant='C', shared_drafts=True) as (client, _, receipts, launch):
        endpoint = '/api/v1/studio/chapters/drafts/analysis/tasks'

        def submit(body):
            response = client.post(endpoint, json=dict(request_id=str(uuid4()), **body))
            assert response.is_success, response.text
            return '/api/v1/film/tasks/' + response.json()['data']['task_id']

        def get(path):
            return client.get(path).raise_for_status().json()['data']

        before = get(CHAPTER)
        body = dict(project_id='project', chapter_id='chapter', draft_id=str(uuid4()),
                    raw_text=raw, scope='classification')
        original = submit(body)
        assert launch(interrupt='adopted').wait(timeout=35) == 82
        failed = get(original + '/result')
        assert failed['status'] == 'failed' and len(receipts) == 1 and receipts[0]['http'] == 429
        retry = submit(dict(body, followup=dict(task_id=failed['task_id'], intent='retry')))
        identity = submit(dict(body, draft_id=str(uuid4()), scope='identity_reading'))
        worker = launch(interrupt='shared-retry')
        wait_for(worker, lambda: all(get(path + '/status')['status'] in ('failed', 'succeeded')
                                     for path in (retry, identity)))
        results = [get(path + '/result') for path in (retry, identity)]
        winner, = [r['result'] for r in results if r['status'] == 'succeeded']
        assert [r['error'] for r in results if r['status'] == 'failed'] == ['操作总预算：模型请求次数已达上限']
        assert [r['http'] for r in receipts] == [429, 200, 200, 200]
        assert receipts[2]['response']['choices'][0]['finish_reason'] == 'tool_calls'
        if receipts[3]['request']['messages'][-1]['role'] == 'tool':
            assert winner['identity_reading']['end_reason'] == 'resolved'
        else:
            assert winner['classifications'][0]['excerpt'] == raw
        operation = winner['budget']['operation']
        assert not any(operation['reserved'].values()) and operation['remaining']['requests'] == 0
        settled = operation['settled']
        assert (settled['requests'], settled['tools'], settled['corrections']) == (4, 1, 1)
        # 429 未返回用量，只比较账面保守占用与后三次受控实报的增量。
        original_usage = failed['result']['budget']['operation']['settled']
        for key, count in [('input', 240), ('output', 75)]:
            assert settled[key] - original_usage[key] == 3 * count
        assert get(CHAPTER) == before
        assert [get(path + '/result') for path in (retry, identity)] == results
        assert len(receipts) == 4


@pytest.mark.parametrize('key,limit,reason', [
    ('seconds', 0, '操作总预算：执行时间已达上限'),
    ('input', 1, '操作总预算：输入 Token 额度不足'),
    ('output', 0, '操作总预算：输出 Token 额度已用尽'),
], ids=['seconds', 'input', 'output'])
def test_no_capacity(key, limit, reason):
    from .test_budget import exercise

    exercise({'operation': {key: limit}}, 0, reason, mysql=True)
