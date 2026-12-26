"""两份合成正式章共用操作，各用独立空库复验两种提交顺序。"""
import json
import os

import pymysql
import pytest

from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url
from tests.simplification_baseline import wait_for, workload
from .controlled import CHAPTER
from .handover import candidate, inputs
from .test_mysql_budget import measured
from .test_owner_correction import call, feedback


@pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL')
@pytest.mark.parametrize('scenario', ['requests-root', 'requests-peer', 'tools-root', 'tools-peer',
                                      'corrections-root', 'corrections-peer', 'review-peer', 'review-root'])
def test_last_share(scenario):
    resource, first = scenario.split('-')
    review = resource == 'review'
    limited = 'requests' if review else resource
    limits = {'operation': {limited: 2 if review else 1}}
    options = {'JELLYFISH_SOURCE_LIMITS': json.dumps(limits)}
    body = candidate()
    body['classifications'][1]['events'][0]['participants'].pop()
    if review:
        # 同一提交缺物件与所有者，多条关系诊断只占一次修正。
        body['classifications'][1]['events'][0]['participants'].pop()
    rounds = []
    if resource == 'tools':
        rounds = [(call('search_source', query='林渡'), 'tool_calls')] * 2
    if resource == 'corrections' or review:
        rounds = [(call('submit_events', request='initial', body=body), 'tool_calls')] * (1 if review else 2)

    url = isolated_mysql_url(os.environ[TARGET_ENV])

    def finish(request):
        if review:
            issues = feedback(request, 'submit_events')['issues']
            assert len(issues) == 3
            # 最后一笔已实发，提供方尚未响应。根行应可立即加锁。
            with pymysql.connect(**url.translate_connect_args(username='user')) as db, db.cursor() as cursor:
                cursor.execute('SELECT execution_progress FROM tasks WHERE id=%s FOR UPDATE NOWAIT',
                               (tasks['root'][2].split('/')[-1],))
                progress = json.loads(cursor.fetchone()[0])
                usage = progress['chapter']['operation_usage']
                assert usage['requests'] == 2 and usage['pending_requests'] == 1
                assert not progress.get('reviews')
                step, = [row['review_step'] for row in progress['calls'].values() if row.get('review_step')]
                assert step['positions'] == [issue['position'] for issue in issues]
        return '{"done":true}'

    rounds.append((finish, 'stop'))
    with workload(iter(rounds), worker_env=options, provider_handler=measured, mysql=True,
                  shared_chapters=True) as (client, _, receipts, launch):
        def get(path):
            return client.get(path).raise_for_status().json()['data']

        client.post('/api/v1/studio/chapters', json=dict(
            id='other', project_id='project', index=2, title='后文', raw_text='')).raise_for_status()
        tasks = {}
        before = {}
        for name, chapter in [('root', CHAPTER), ('peer', '/api/v1/studio/chapters/other')]:
            for patch in [dict(raw_text=inputs().raw_text), dict(source_identities=[
                    dict(row, source='manual', mentioned_only=False) for row in inputs(True).identities])]:
                client.patch(chapter, json=dict(patch, expected_basis_version=get(chapter)['basis_version'])).raise_for_status()
            before[name] = get(chapter)
            request = dict(request_id=name)
            endpoint = chapter + '/analysis/tasks'
            key = client.post(endpoint, json=request).raise_for_status().json()['data']['task_id']
            tasks[name] = (endpoint, request, '/api/v1/film/tasks/' + key)
        worker = launch(interrupt='last-' + scenario)
        winner = 'root' if review else first
        for name, (endpoint, request, task) in tasks.items():
            wait_for(worker, lambda: get(task + '/status')['status'] in ('failed', 'succeeded'))
            result = get(task + '/result')
            print(name, task, result.get('error'), len(receipts))
            report = result['result']['budget']
            own = report['task']['used']
            print(own, report.get('stop_reason'))
            if name != winner:
                reason = {'tools': '工具次数已达上限', 'requests': '模型请求次数已达上限',
                          'corrections': '自主修正轮次已达上限', 'review': '已预留必要复核请求'}
                # 复核已先转占时，探索面对的是用尽的次数。
                key = 'requests' if scenario == 'review-root' else resource
                assert report['stop_reason'] == '操作总预算：' + reason[key]
                assert not report.get('delivery')
                assert get(endpoint.removesuffix('/analysis/tasks')) == before[name]
            if name == winner or scenario != 'review-peer':
                assert report['operation']['remaining'][limited] == 0
            assert own[limited] == (limits['operation'][limited] if name == winner else 0)
            assert own['requests'] == int(name == winner) + int(resource in ('tools', 'corrections') or review and name == winner)
            assert own['tools'] == int(resource == 'corrections' or name == winner and resource in ('tools', 'review'))
            assert own['corrections'] == int(name == winner and resource in ('corrections', 'review'))
            assert sum(stage['requests'] for stage in report['stages'].values()) == own['requests']
            assert report['stages'].get('semantic', {}).get('corrections', 0) == own['corrections']
            assert report['task']['reserved'] == dict(input=0, output=0)
            assert (own['input'], own['output']) == (240 * own['requests'], 75 * own['requests'])
            assert client.post(endpoint, json=request).raise_for_status().json()['data']['task_id'] == result['task_id']
            assert get(task + '/result') == result
        assert len(receipts) == len(rounds)
        with pymysql.connect(**url.translate_connect_args(username='user')) as db, db.cursor() as cursor:
            cursor.execute('SELECT execution_progress FROM tasks WHERE id=%s',
                           (tasks['root'][2].split('/')[-1],))
            progress = json.loads(cursor.fetchone()[0])
            interaction = progress['chapter']
        usage = interaction['operation_usage']
        assert usage['requests'] == len(receipts)
        assert usage['tools'] == (1 if resource == 'tools' else len(rounds) - 1)
        assert usage['corrections'] == int(resource in ('corrections', 'review'))
        assert usage['input'] == len(receipts) * 240 and usage['output'] == len(receipts) * 75
        assert not any(usage['pending_' + key] for key in ('requests', 'input', 'output'))
        assert not progress.get('reviews')
        if review:
            assert sum(bool(row.get('review_step')) for row in progress['calls'].values()) == 1
        if review or resource == 'corrections':
            assert feedback(receipts[-1]['request'], 'submit_events')['issues']
        if resource == 'tools':
            assert feedback(receipts[-1]['request'], 'search_source')['matches']
