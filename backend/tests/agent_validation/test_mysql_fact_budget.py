"""T28 两份草稿使用正式章节实际初判，共享同一合成操作的最后额度。"""
import json
import os
from threading import Event
from uuid import uuid4

import pytest

from tests.isolated_mysql import TARGET_ENV
from tests.simplification_baseline import stop, wait_for, workload
from .controlled import CHAPTER
from .test_admission import execute
from .test_mysql_budget import from_source, measured
from .test_owner_correction import call, feedback

pytestmark = pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL')


@pytest.mark.parametrize('resource,reason,restart', [
    ('requests', '模型请求次数', False),
    ('tools', '工具次数', False),
    pytest.param('tools', '工具次数', True, id='restart'),
    ('corrections', '自主修正轮次', False),
])
def test_last_fact_allowance(resource, reason, restart):
    raw = '林渡代为保管工程师的眼镜。'
    replies = [(from_source(raw, json.dumps(value)), 'stop') for value in (
        dict(classifications=[dict(excerpt=raw, category='剧情正文')]),
        dict(identities=[dict(unit=1, name=name, excerpt=name, reason='直接出现',
                              attributes=dict(kind='object' if name == '眼镜' else 'person'))
                         for name in ('林渡', '工程师', '眼镜')]))]
    limits = {'operation': {resource: 1}}
    options = {'JELLYFISH_SOURCE_AGENT': '1', 'JELLYFISH_SOURCE_LIMITS': json.dumps(limits)}
    with workload(iter(replies), worker_env=options, provider_handler=measured, mysql=True,
                  candidate_requests=3, variant='C', shared_drafts=True) as (client, _, receipts, launch):
        def get(path):
            return client.get(path).raise_for_status().json()['data']

        client.patch(CHAPTER, json=dict(raw_text=raw, expected_basis_version=get(CHAPTER)['basis_version'])).raise_for_status()
        first = launch()
        followup = {}
        for scope in ('classification', 'identity_reading'):
            task = execute(client, first, client.post(CHAPTER + '/analysis/tasks', json=dict(
                request_id=str(uuid4()), scope=scope, basis_version=get(CHAPTER)['basis_version'], **followup)))
            assert task['status'] == 'succeeded', task
            followup = dict(followup=dict(intent='reanalyze_with_new_budget', task_id=task['task_id']))
        stop(first)
        before = get(CHAPTER)
        release = Event()

        ids = {row['name']: row['id'] for row in task['result']['identity_reading']['identities']}
        owner = dict(start=0, excerpt=raw, code='owns', source=ids['工程师'], target=ids['眼镜'], scope='现实')
        keeper = dict(owner, source=ids['林渡'])

        def search(request):
            assert json.loads(request['messages'][1]['content'])['raw_text'] == raw
            return call('search_source', query='工程师')

        if resource == 'tools':
            replies.extend([(search, 'tool_calls')] * 2)
        elif resource == 'corrections':
            replies.extend([(from_source(raw, json.dumps(dict(relations=[keeper, owner]))), 'stop')] * 2)

        def hold(request):
            if resource == 'tools':
                hit, = feedback(request, 'search_source')['matches']
                assert hit['excerpt'] == '工程师' and hit['reference'] and '工程师的眼镜' in hit['context']
            elif resource == 'requests':
                assert json.loads(request['messages'][1]['content'])['raw_text'] == raw
            else:
                assert json.loads(request['messages'][-1]['content'])['review_objects'] == [ids['眼镜']]
            assert release.wait(40)
            if resource == 'corrections':
                return json.dumps(dict(findings=[
                    dict(claim=keeper, kind='代管', reason='只证明代管', counter=[]),
                    dict(claim=owner, kind='客观归属', reason='叙述者明确眼镜所属', counter=[]),
                ]))
            return json.dumps(dict(no_additions=[dict(start=0, excerpt=raw, reason='无新增')]))

        replies.append((hold, 'stop'))
        endpoint = '/api/v1/studio/chapters/drafts/analysis/tasks'
        tasks = {}
        for _ in range(2):
            body = dict(project_id='project', chapter_id='chapter', draft_id=str(uuid4()), raw_text=raw,
                        scope='story_facts', request_id=str(uuid4()),
                        source_classifications=before['understanding']['classifications'])
            accepted = client.post(endpoint, json=body)
            tasks[accepted.raise_for_status().json()['data']['task_id']] = body
            if restart and len(tasks) == 1:
                # 首个任务已收到工具请求。接管后从回执继续，与第二份草稿争用最后一次补查。
                assert launch(interrupt='return-1').wait(timeout=45) == 81
                assert len(receipts) == 3 and get(CHAPTER) == before
                assert client.post(endpoint, json=body).raise_for_status().json()['data']['task_id'] in tasks
        assert len(tasks) == 2
        paths = ['/api/v1/film/tasks/' + key for key in tasks]
        worker = launch(interrupt='shared-' + ('retry' if resource == 'corrections' else resource))
        count = 1 if resource == 'requests' else 3
        try:
            wait_for(worker, lambda: len(receipts) == 2 + count and any(
                get(path + '/status')['status'] == 'failed' for path in paths))
            assert get(CHAPTER) == before
            assert 'response' not in receipts[-1]
        finally:
            release.set()
        wait_for(worker, lambda: all(get(path + '/status')['status'] in ('failed', 'succeeded') for path in paths))
        results = [get(path + '/result') for path in paths]
        assert sorted(item['status'] for item in results) == ['failed', 'succeeded'], results
        assert len(receipts) == 2 + count

        winner, = [item['result'] for item in results if item['status'] == 'succeeded']
        if resource == 'tools':
            assert feedback(receipts[-1]['request'], 'search_source')['matches']
        if resource == 'corrections':
            assert json.loads(receipts[-1]['request']['messages'][-1]['content'])['review_objects'] == [ids['眼镜']]
            assert winner['relations'][0]['pending_review']
        assert [item['error'] for item in results if item['status'] == 'failed'] == [f'操作总预算：{reason}已达上限']
        for item in results:
            report = item['result']['budget']
            assert report['operation']['remaining'][resource] == 0
            assert report['operation']['used'][resource] == 1
            view = report['task']
            used = view['used']
            assert used[resource] == int(item['status'] == 'succeeded')
            assert view['remaining'][resource] == view['limits'][resource] - used[resource]
        print('双任务', [(item['task_id'], item['status'], item['result']['budget']) for item in results])
        operation = winner['budget']['operation']
        assert operation['settled']['requests'] == count
        for key, expected in [('input', 240 * count), ('output', 75 * count),
                              ('tools', int(resource == 'tools')), ('corrections', int(resource == 'corrections'))]:
            assert sum(item['result']['budget']['task']['settled'][key] for item in results) == expected
            assert operation['settled'][key] == expected
        assert operation['reserved'] == dict(input=0, output=0)
        for key, body in tasks.items():
            assert client.post(endpoint, json=body).raise_for_status().json()['data']['task_id'] == key
        assert [get(path + '/result') for path in paths] == results
        assert len(receipts) == 2 + count and get(CHAPTER) == before


@pytest.mark.parametrize('interrupt,limit', [(None, 3), ('unknown', 3), ('return-2', 2), ('return-2', 3), ('return-2', 4)])
def test_fact_budget_takeover(interrupt, limit):
    from .test_fact_resume import check_resume_facts

    check_resume_facts(interrupt, mysql=True, request_limit=limit)
