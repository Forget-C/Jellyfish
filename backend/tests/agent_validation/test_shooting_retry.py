"""逐场保留成功、明确失败和实收未知。"""
import json
from uuid import uuid4

import pytest

from .controlled import BACKEND, provider, wait_for, workload
from .test_shooting_batch import data, prepare


def test_partial_retry():
    assert not (BACKEND / '.env').exists()

    def extract(request):
        name = json.loads(request['messages'][-1]['content'])['script_text'][:2]
        prop = dict(kind='prop', name=name, excerpt=name, description='旧物')
        return [({'content': json.dumps(dict(objects=[prop]))}, 'stop')]

    replies = iter([('{"clues":[]}', 'stop'), (extract, 'chunks'), ('', 'error'), ('', 'unknown'),
                    (extract, 'chunks'), ('', 'error')])
    with workload(replies, provider_handler=provider) as (client, _, receipts, launch):
        path, body = prepare(client)
        body['targets'] = dict.fromkeys('abc')
        query = dict(project_id='project')

        def submit(payload):
            return client.post(path + '/object-batch', params=query, json=payload)

        tasks = data(submit(body))['object_task_ids']

        def result(task):
            return data(client.get('/api/v1/film/tasks/' + task + '/result'))

        worker = launch()
        wait_for(worker, lambda: all(result(t)['status'] in ('failed', 'succeeded') for t in tasks.values()))
        outcomes = {key: result(task) for key, task in tasks.items()}
        success, = [k for k, item in outcomes.items() if item['status'] == 'succeeded']
        failed, = [k for k, item in outcomes.items() if item.get('error_code') == 'submission_failed']
        unknown, = [k for k, item in outcomes.items() if item.get('error_code') == 'chapter_request_unknown']
        assert outcomes[failed]['status'] == outcomes[unknown]['status'] == 'failed'
        assert len(receipts) == 4 and receipts[2]['http'] == 400
        assert data(submit(body))['object_task_ids'] == tasks

        def resubmit(key):
            return dict(body, request_id=str(uuid4()), targets={key: tasks[key]})

        def options(key):
            return data(client.get(path + '/objects', params=dict(query, scene_id=key)))

        assert not options(failed)['candidates'] and not options(unknown)['candidates']
        assert submit(resubmit(unknown)).status_code == 409
        direct = dict(query, scene_id=unknown, request_id=str(uuid4()))
        assert client.post(path + '/objects', params=direct).status_code == 409
        candidate, = options(success)['candidates']
        changes = {success: dict(task_id=tasks[success], items={candidate['id']: dict(description='手写保留')})}
        saved = data(client.put(path + '/candidate-edits', params=query,
                                json=dict(revision=body['revision'], changes=changes)))
        body['revision'] = saved['revision']
        conflict = submit(resubmit(success))
        assert conflict.status_code == 409 and '未采用修改' in conflict.text
        assert len(receipts) == 4

        retry = resubmit(failed)
        new = data(submit(retry))['object_task_ids']
        assert new == {**tasks, failed: new[failed]} and new[failed] != tasks[failed]
        wait_for(worker, lambda: result(new[failed])['status'] in ('succeeded', 'failed'))
        outcome = result(new[failed])
        assert outcome['status'] == 'succeeded', outcome
        assert result(tasks[failed])['error_code'] == 'submission_failed'
        assert result(tasks[unknown])['error_code'] == 'chapter_request_unknown'
        assert data(submit(retry))['object_task_ids'] == new
        assert options(success)['candidates'] == [dict(candidate, description='手写保留')]
        assert outcome['usage']['stages']['retry']['requests'] == 1
        def organizations():
            page = data(client.get('/api/v1/film/tasks', params=query))
            return [row for row in page['items'] if row['target_type'] == 'storyboard_organization']

        wait_for(worker, lambda: all(row['status'] in ('succeeded', 'failed', 'cancelled') for row in organizations()))
        failed_group, = [row['task_id'] for row in organizations() if row['status'] == 'failed']
        assert result(failed_group)['error_code'] == 'submission_failed'
        assert result(new[failed])['usage']['plan']['requests'] == len(receipts) == 6
        lines = [json.loads(r['request']['messages'][-1]['content']).get('script_text') for r in receipts[1:5]]
        assert len(set(lines[:3])) == 3 and lines[1] == lines[3]


@pytest.mark.parametrize('action', ['discard', 'adopt'])
def test_repeat_respects_review(action):
    assert not (BACKEND / '.env').exists()
    prop = dict(kind='prop', name='红伞', excerpt='红伞', description='旧物')
    reply = [({'content': json.dumps(dict(objects=[prop]))}, 'stop')], 'chunks'
    replies = iter([('{"clues":[]}', 'stop'), reply, reply])
    with workload(replies, provider_handler=provider) as (client, _, receipts, launch):
        path, body = prepare(client)
        query = dict(project_id='project')

        def submit():
            return data(client.post(path + '/object-batch', params=query, json=body))['object_task_ids']['a']

        def options():
            return data(client.get(path + '/objects', params=dict(query, scene_id='a')))

        first = submit()
        worker = launch()
        wait_for(worker, lambda: options()['status'] == 'succeeded')
        item, = options()['candidates']
        key = item['id']
        change = dict(revision=body['revision'], scene_id='a', scope='object', object_action=action,
                      object_task=first, object_id=key, choices={key: None})
        saved = data(client.put(path + '/context', params=query, json=change))
        body.update(revision=saved['revision'], request_id=str(uuid4()), targets={'a': first})
        second = submit()
        assert first != second
        wait_for(worker, lambda: options()['status'] == 'succeeded')
        assert not options()['candidates']
        draft = data(client.get(path, params=query))
        adopted = draft['contexts']['a']['objects']
        assert [row['id'] for row in adopted] == ([key] if action == 'adopt' else [])
        assert len(receipts) == 3
