"""S07-52 每例使用独立空库，两份新建稿在同一合成操作中竞争。"""
import json
import os
from threading import Event
from uuid import uuid4

import pytest

from tests.isolated_mysql import TARGET_ENV
from tests.simplification_baseline import stop, wait_for, workload
from .controlled import CHAPTER
from .test_admission import execute
from .test_mysql_budget import measured
from .test_owner_correction import call, feedback
from .test_script_batches import plan, roster

pytestmark = pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL')


@pytest.mark.parametrize('resource', ['requests', 'corrections', 'tools', 'task', 'restart', 'unknown'])
def test_last_script_allowance(resource):
    restart = resource == 'restart'
    unknown = resource == 'unknown'
    if restart or unknown:
        resource = 'corrections'
    raw = '场1 山顶\n动作：雪停。\n场2 独立情境 海边\n潮涨。\n钟响。'
    replies = [roster(raw), roster(raw)]
    limits = {'operation': {resource: 3 if resource == 'requests' else 1}}
    if resource == 'task':
        limits = {'task': {'requests': 1}}
    options = {'JELLYFISH_SOURCE_AGENT': '1', 'JELLYFISH_SOURCE_LIMITS': json.dumps(limits)}
    with workload(iter(replies), worker_env=options, provider_handler=measured, mysql=True,
                  candidate_requests=3, variant='C', shared_drafts=True) as (client, _, receipts, launch):
        endpoint = '/api/v1/studio/chapters/drafts/analysis/tasks'

        def get(path):
            return client.get(path).raise_for_status().json()['data']

        def submit(body):
            response = client.post(endpoint, json=body)
            assert response.is_success, response.text
            return response.json()['data']['task_id']

        first = launch()
        drafts = []
        for _ in range(2):
            draft = dict(project_id='project', draft_id=str(uuid4()), raw_text=raw)
            identity = execute(client, first, client.post(endpoint, json=dict(
                draft, scope='identity_reading', request_id=str(uuid4()))))
            assert identity['result']['identity_reading']['complete'], identity
            drafts.append(dict(draft, scope='script', spans=[dict(start=0, end=len(raw))],
                               followup=dict(task_id=identity['task_id'], intent='reanalyze_with_new_budget'),
                               previous_task_id=identity['task_id'], request_id=str(uuid4())))
        stop(first)
        before = get(CHAPTER)
        release = Event()

        def hold(request):
            if resource == 'tools':
                assert feedback(request, 'search_source')['matches'][0]['excerpt'] == '钟响'
            assert release.wait(40)
            return plan('潮涨。', '钟响。')[0] if resource == 'requests' else plan('钟响。')[0]

        if resource != 'requests':
            replies.extend([plan('潮涨。')] * 2)
        if resource == 'tools':
            replies.extend([(call('search_source', query='钟响'), 'tool_calls')] * 2)
        replies.append((hold, 'stop'))
        tasks = {}
        for body in drafts:
            key = submit(body)
            tasks[key] = body
            if restart and len(tasks) == 1:
                assert launch(interrupt='return-1').wait(timeout=45) == 81
                assert len(receipts) == 3 and submit(body) == key
        assert len(tasks) == 2
        paths = ['/api/v1/film/tasks/' + key for key in tasks]
        barrier = {'corrections': 'retry', 'task': 'retry'}.get(resource, resource)
        worker = launch(interrupt='shared-' + barrier)
        count = dict(requests=3, corrections=5, tools=7, task=4)[resource]
        try:
            wait_for(worker, lambda: len(receipts) == count and any(
                get(path + '/status')['status'] == 'failed' for path in paths))
            print('在途', len(receipts), [get(path + '/status')['status'] for path in paths])
            if resource != 'task':
                assert 'response' not in receipts[-1]
                assert sorted(get(path + '/status')['status'] for path in paths) == ['failed', 'running']
            if unknown:
                worker.kill()
                worker.wait(timeout=10)
                worker = launch()
        finally:
            release.set()
        wait_for(worker, lambda: all(get(path + '/status')['status'] in ('failed', 'succeeded') for path in paths))
        results = [get(path + '/result') for path in paths]
        for item in results:
            report = item['result']['budget']
            local, total = report['task'], report['operation']
            print(item['task_id'], item['status'], item.get('error'), local['used'], total['used'], total['reserved'])
            assert report['accepted']['ranges'] == [[0, len(raw)]]
            assert local['remaining']['requests'] == local['limits']['requests'] - local['used']['requests']
            if resource == 'task':
                assert local['remaining']['requests'] == 0 and total['remaining']['requests'] > 0
                assert '任务模型请求次数' in item['error']
            else:
                assert total['remaining'][resource] == 0
                assert total['used'][resource] == limits['operation'][resource]
            if item['status'] == 'failed':
                assert report['verified']['script_batches'][0]['parts'][-1]['excerpt'] == '动作：雪停。'
                assert report['unprocessed'] == [[raw.index('场2'), len(raw)]]
                if resource != 'requests':
                    assert report['script_correction'] == [raw.index('钟响'), len(raw)]
            else:
                candidate = item['result']['script_candidate']
                assert [part['text'] for scene in candidate['scenes'] for part in scene['items']] == [
                    '雪停。', '潮涨。', '钟响。']
                assert total['settled']['input'] == count * 240 and total['settled']['output'] == count * 75
                assert total['reserved'] == dict(input=0, output=0)
        budgets = [item['result']['budget'] for item in results]
        assert sum(b['task']['used']['requests'] for b in budgets) == count - 2
        assert sum(item['status'] == 'succeeded' for item in results) == int(resource != 'task' and not unknown)
        if unknown:
            assert sum(b['task']['unknown']['input'] > 0 for b in budgets) == 1
        if resource != 'task':
            assert sum('操作总预算' in item['error'] for item in results if item['status'] == 'failed') == 1
        assert len(receipts) == count
        for key, body in tasks.items():
            assert submit(body) == key
        assert [get(path + '/result') for path in paths] == results
        assert len(receipts) == count and get(CHAPTER) == before
