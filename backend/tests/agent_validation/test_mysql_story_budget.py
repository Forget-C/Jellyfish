"""两个独立草稿共享合成操作，实收与额度按公开回执核对。"""
import json
import os
from uuid import uuid4

import pytest

from tests.isolated_mysql import TARGET_ENV
from tests.simplification_baseline import wait_for, workload
from .controlled import CHAPTER
from .handover import candidate, inputs
from .test_batches import call, feedback
from .test_mysql_budget import measured

pytestmark = pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL')


def test_last_request():
    check_contention('requests')


def test_last_tool():
    check_contention('tools')


def check_contention(resource):
    """相同任务上限，操作只剩一次指定资源。"""
    limits = {'operation': {resource: 1}}
    options = {'JELLYFISH_SOURCE_AGENT': '1', 'JELLYFISH_SOURCE_LIMITS': json.dumps(limits)}
    body = candidate()
    body['classifications'][1]['events'] *= 128
    answer = (json.dumps(body, ensure_ascii=False), 'stop')
    tools = resource == 'tools'
    search = (call('search_source', 'read', query='林渡'), 'tool_calls')
    rounds = [search, search, answer] if tools else [answer]
    with workload(iter(rounds), worker_env=options, provider_handler=measured, mysql=True,
                  candidate_requests=3, variant='C', shared_drafts=True) as (client, _, receipts, launch):
        def get(path):
            return client.get(path).raise_for_status().json()['data']

        before = get(CHAPTER)
        tasks = []
        for _ in range(2):
            request = dict(project_id='project', chapter_id='chapter', draft_id=str(uuid4()),
                           raw_text=inputs().raw_text, request_id=str(uuid4()))
            response = client.post('/api/v1/studio/chapters/drafts/analysis/tasks', json=request)
            tasks.append('/api/v1/film/tasks/' + response.raise_for_status().json()['data']['task_id'])
        assert len(set(tasks)) == 2
        worker = launch(interrupt='shared-' + resource)
        wait_for(worker, lambda: all(get(path + '/status')['status'] in ('failed', 'succeeded') for path in tasks))
        results = [get(path + '/result') for path in tasks]
        reports = [item['result']['budget'] for item in results]
        assert [item['error'] for item in results if item['status'] == 'failed'] == [
            '操作总预算：工具次数已达上限' if tools else '操作总预算：模型请求次数已达上限']
        winner, = (r for r in reports if r['task']['used'][resource])
        for layer in ('task', 'operation'):
            view = winner[layer]
            assert view['reserved'] == dict(input=0, output=0)
            count = (2 if layer == 'task' else 3) if tools else 1
            assert view['settled']['requests'] == count
            assert (view['settled']['input'], view['settled']['output']) == (240 * count, 75 * count)
        assert all(r['task']['remaining'][resource] == r['task']['limits'][resource]
                   - r['task']['used'][resource] for r in reports)
        assert len(receipts) == (3 if tools else 1)
        if tools:
            assert feedback(receipts[-1]['request'], 'read')['status'] == '完整'
            assert winner['search_results'] == ['完整']
        assert sorted(item['status'] for item in results) == ['failed', 'succeeded']
        assert sorted(r['task']['used'][resource] for r in reports) == [0, 1]
        for report in reports:
            assert report['operation']['remaining'][resource] == 0
            assert report['operation']['used'][resource] == 1
        assert get(CHAPTER) == before
