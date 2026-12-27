"""逐场保留成功、明确失败和实收未知。"""
import json
from uuid import uuid4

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
