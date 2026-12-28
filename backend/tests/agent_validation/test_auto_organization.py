"""部分提取成功后，从公开回执重建增量整理范围。"""
import json
import os
from uuid import uuid4

from tests.isolated_mysql import TARGET_ENV

from .controlled import BACKEND, provider, wait_for, workload
from .test_organization_capacity import batch, independent
from .test_shooting_batch import data, prepare


def test_partial_organization_and_retry():
    partial_organization()


def partial_organization(endpoint=None):
    assert not (BACKEND / '.env').exists()

    def extract(request):
        line = json.loads(request['messages'][-1]['content'])['script_text']
        prop = dict(kind='prop', name=line[:2], excerpt=line, description='旧物')
        return [(dict(content=json.dumps(dict(objects=[prop]))), 'stop')]

    replies = iter([('{"clues":[]}', 'stop'), (extract, 'chunks'), ('', 'error'), (extract, 'chunks'),
                    (independent, 'stop'), (extract, 'chunks'), (independent, 'stop')])
    with workload(replies, endpoint, endpoint, provider_handler=provider, mysql=bool(os.getenv(TARGET_ENV))) as (client, _, receipts, launch):
        keys = [uuid4().hex for _ in range(3)]
        path, body = prepare(client, keys=keys)
        body['targets'] = dict.fromkeys(keys)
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
        return clue, tasks, first, failed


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


def test_all_extractions_trigger_one_partitioned_organization():
    from .test_admission import MODEL

    assert not (BACKEND / '.env').exists()
    lines = dict(zip('abc', ('红伞落地。', '蓝帽落地。', '绿鞋落地。'), strict=True))

    def extract(request):
        line = json.loads(request['messages'][-1]['content'])['script_text']
        prop = dict(kind='prop', name=line[:2], excerpt=line[:5], description='旧物')
        return [(dict(content=json.dumps(dict(objects=[prop]))), 'stop')]

    replies = [('{"clues":[]}', 'stop')] + [(extract, 'chunks')] * 3 + [(independent, 'stop')] * 3
    with workload(iter(replies), provider_handler=provider) as (client, _, receipts, launch):
        client.patch(MODEL, json=dict(capability_profile=dict(max_input_tokens=13600))).raise_for_status()
        raw = ''.join(line + '风' * 495 for line in lines.values())
        path, body = prepare(client, raw, width=500)
        body['targets'] = dict.fromkeys(lines)
        query = dict(project_id='project')

        def submit():
            return data(client.post(path + '/object-batch', params=query, json=body))

        def overview():
            return data(client.get(path + '/cross-scene-objects', params=query))

        accepted = submit()
        tasks = accepted['object_task_ids']
        clue, = accepted['clue_tasks']
        worker = launch()
        wait_for(worker, lambda: overview()['report'])
        report = overview()['report']
        assert submit()['object_task_ids'] == tasks
        page = data(client.get('/api/v1/film/tasks', params=query))
        group, = [row for row in page['items'] if row['target_type'] == 'storyboard_organization']
        assert group['task_id'] == report['id']
        assert {entry['scene']: entry['task'] for entry in report['entries']} == tasks
        assert all(entry['reason'] == 'independent' for entry in report['entries'])
        assert len(receipts) == 7
        pairs = [batch(row['request']) for row in receipts[4:]]
        assert sorted(''.join(sorted(item['scene'] for item in pair)) for pair in pairs) == ['ab', 'ac', 'bc']
        ids = [clue, *tasks.values(), report['id']]
        outcomes = [data(client.get('/api/v1/film/tasks/' + key + '/result')) for key in ids]
        print('complete', ids, [len(pair) for pair in pairs])
        for outcome, count in zip(outcomes, (1, 1, 1, 1, 3), strict=True):
            assert outcome['status'] == 'succeeded'
            assert outcome['usage']['plan']['requests'] == 7
            assert sum(stage['requests'] for stage in outcome['usage']['stages'].values()) == count
        organization = outcomes[-1]['result']
        assert organization['sources'] == tasks and not organization['excluded_scenes']
        assert [set(row['members']) for row in organization['organization_batches']] == [
            {item['id'] for item in pair} for pair in pairs]
