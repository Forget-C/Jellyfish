"""部分提取成功后，从公开回执重建增量整理范围。"""
import json
import os
from uuid import uuid4

from tests.isolated_mysql import TARGET_ENV

from .controlled import BACKEND, provider, wait_for, workload
from .test_organization_capacity import batch, independent
from .test_shooting_batch import data, prepare


def test_partial_organization_and_retry():
    assert not (BACKEND / '.env').exists()

    def extract(request):
        line = json.loads(request['messages'][-1]['content'])['script_text']
        prop = dict(kind='prop', name=line[:2], excerpt=line, description='旧物')
        return [(dict(content=json.dumps(dict(objects=[prop]))), 'stop')]

    replies = iter([('{"clues":[]}', 'stop'), (extract, 'chunks'), ('', 'error'), (extract, 'chunks'),
                    (independent, 'stop'), (extract, 'chunks'), (independent, 'stop')])
    with workload(replies, provider_handler=provider, mysql=bool(os.getenv(TARGET_ENV))) as (client, _, receipts, launch):
        path, body = prepare(client)
        body['targets'] = dict.fromkeys('abc')
        query = dict(project_id='project')

        def submit():
            return data(client.post(path + '/object-batch', params=query, json=body))

        def report():
            return data(client.get(path + '/cross-scene-objects', params=query))['report']

        def result(task):
            return data(client.get('/api/v1/film/tasks/' + task + '/result'))

        accepted = submit()
        tasks = accepted['object_task_ids']
        clue, = accepted['clue_tasks']
        worker = launch()
        wait_for(worker, report)
        first = report()['id']
        failed, = [s for s, key in tasks.items() if result(key)['status'] == 'failed']
        success = set(tasks) - {failed}
        assert {item['scene'] for item in batch(receipts[4]['request'])} == success
        assert {entry['scene'] for entry in report()['entries']} == success
        initial = result(first)['result']
        assert initial['sources'] == tasks
        assert initial['excluded_scenes'] == [failed]
        reopened = data(client.get(path, params=query))
        assert reopened['object_task_ids'] == tasks
        body.update(revision=reopened['revision'], request_id=str(uuid4()), targets={failed: tasks[failed]})
        retry = submit()['object_task_ids'][failed]
        wait_for(worker, lambda: report() and report()['id'] != first)
        last = report()['id']
        assert result(last)['result']['sources'] == {failed: retry}
        assert result(first)['result'] == initial
        assert len(receipts) == 7
        ids = [clue, *tasks.values(), first, retry, last]
        usage = [result(key)['usage'] for key in ids]
        assert sum(stage['requests'] for item in usage for stage in item['stages'].values()) == 7
        assert all(item['plan']['requests'] == 7 for item in usage)


def test_failed_scene_alone_does_not_trigger_organization():
    assert not (BACKEND / '.env').exists()
    prop = dict(kind='prop', name='蓝帽', excerpt='蓝帽落地。', description='旧物')
    reply = [(dict(content=json.dumps(dict(objects=[prop]))), 'stop')], 'chunks'
    replies = iter([('{"clues":[]}', 'stop'), ('', 'error'), reply])
    with workload(replies, provider_handler=provider) as (client, _, receipts, launch):
        path, body = prepare(client)
        query = dict(project_id='project')

        def submit():
            return data(client.post(path + '/object-batch', params=query, json=body))

        task = submit()['object_task_ids']['a']
        worker = launch()
        wait_for(worker, lambda: data(client.get('/api/v1/film/tasks/' + task + '/result'))['status'] == 'failed')
        body.update(request_id=str(uuid4()), targets={'b': None})
        accepted = submit()
        assert set(accepted['object_task_ids']) == {'a', 'b'}
        tasks = data(client.get('/api/v1/film/tasks', params=query))['items']
        assert len(tasks) == 3
        second = accepted['object_task_ids']['b']
        wait_for(worker, lambda: data(client.get('/api/v1/film/tasks/' + second + '/result'))['status'] == 'succeeded')
        assert len(receipts) == 3
