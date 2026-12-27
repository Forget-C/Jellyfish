"""同一业务目标从默认条件和收紧后的受理入口进入。"""
import json

import pytest

from .controlled import BACKEND, provider, task_cap, wait_for, workload
from .shooting_baseline import submit
from .test_organization_capacity import independent
from .test_shooting_batch import data, prepare


@pytest.mark.parametrize('limit', [None, 1])
def test_check_retry(limit):
    assert not (BACKEND / '.env').exists()
    replies = iter([([(dict(content=content), 'stop')], 'chunks') for content in ('{}', '{"issues":[]}')])
    with workload(replies, worker_env=task_cap(limit), provider_handler=provider) as (client, _, receipts, launch):
        def get(path):
            return data(client.get(path))

        _, task, read = submit(client, get, 'check', 'check')
        worker = launch()
        wait_for(worker, lambda: get(read)['status'] in ('succeeded', 'failed'))
        opened = get(read)
        usage = get('/api/v1/film/tasks/' + task + '/result')['usage']
        assert usage['plan']['requests'] == len(receipts) == (1 if limit else 2)
        if limit:
            assert opened['status'] == 'failed' and opened['report'] is None
            assert '请求' in opened['error'], opened
        else:
            assert opened['status'] == 'succeeded' and opened['report'] == {'issues': []}


@pytest.mark.parametrize('limit', [None, 1])
def test_batch_retry(limit):
    assert not (BACKEND / '.env').exists()

    def answer(request):
        line = next(json.loads(message['content'])['script_text'] for message in request['messages']
                    if message['role'] == 'user' and 'script_text' in message['content'])
        prop = dict(kind='prop', name=line[:2], excerpt=line, description='旧物')
        return [(dict(content=json.dumps(dict(objects=[prop]))), 'stop')]

    initial = [('{"clues":[]}', 'stop'), ([(dict(content='{}'), 'stop')], 'chunks')]
    replies = iter(initial + [(answer, 'chunks')] * (2 if limit else 3) + [(independent, 'stop')])
    with workload(replies, worker_env=task_cap(limit), provider_handler=provider) as (client, _, receipts, launch):
        path, body = prepare(client)
        query = dict(project_id='project')
        body['targets'] = dict.fromkeys('abc')
        accepted = data(client.post(path + '/object-batch', params=query, json=body))
        tasks = accepted['object_task_ids']

        def results():
            return [data(client.get('/api/v1/film/tasks/' + key + '/result')) for key in tasks.values()]

        def report():
            return data(client.get(path + '/cross-scene-objects', params=query))['report']

        worker = launch()
        wait_for(worker, report)
        rows = results()
        assert sorted(row['status'] for row in rows) == ['failed' if limit else 'succeeded'] + ['succeeded'] * 2, rows
        counts = [sum(stage['requests'] for stage in row['usage']['stages'].values()) for row in rows]
        assert sorted(counts) == [1, 1, 1 if limit else 2]
        assert len(receipts) == sum(counts) + 2
        assert all(row['usage']['plan']['requests'] == len(receipts) for row in rows)
        assert len(report()['entries']) == (2 if limit else 3)
        assert data(client.get(path, params=query))['object_task_ids'] == tasks


@pytest.mark.parametrize('kind,target,snapshot,requests,seconds', [
    ('directing_shooting_check', 'directing_chapter', {}, 6, 180),
    ('directing_chapter_clues', 'storyboard_clues', {}, 6, 180),
    ('directing_object_extract', 'storyboard_objects', {}, 5, 120),
    ('directing_object_organize', 'storyboard_organization', {}, 12, 300),
    ('directing_storyboard', 'storyboard_draft', {}, 30, 600),
    ('directing_storyboard', 'storyboard_draft', {'chapter_candidate': 'prior'}, 8, 180),
])
def test_policy_on_reclaim(kind, target, snapshot, requests, seconds):
    from app.models.task import Task
    from app.services.directing.task_budget import ChapterBudget

    usage = dict(requests=1, output=50, pending_output=80)
    task = Task(id='task', kind=kind, target_type=target, input_snapshot=snapshot,
                execution_state={'budget_usage': usage})
    budget = ChapterBudget.for_task(task, 900)
    view = budget.report()
    assert view['task']['limits'] == dict(requests=requests, seconds=seconds, tools=16, corrections=2,
                                          input=1_048_576, output=65_536)
    assert view['operation']['limits'] == dict(requests=144, seconds=1800, tools=32, corrections=12,
                                               input=8_388_608, output=1_048_576)
    assert view['task']['remaining']['requests'] == requests - 1
    assert view['task']['remaining']['output'] == 65_536 - 50 - 80
    assert budget.start_request(['继续'])[1]['max_tokens'] == 65_536 - 50 - 80


@pytest.mark.parametrize('missing', ['direction_limits', 'operation_root', 'direction_basis'])
def test_direction_reclaim_requires_frozen_policy_and_owner(missing):
    from app.models.task import Task
    from app.services.directing.errors import DirectingOutputError
    from app.services.directing.task_budget import ChapterBudget

    snapshot = dict(agent_input={}, operation_root='task', direction_limits=dict(requests=2, seconds=120))
    progress = dict(direction_basis='basis')
    snapshot.pop(missing, None)
    progress.pop(missing, None)
    task = Task(id='task', kind='shooting_direction', target_type='shooting_direction',
                input_snapshot=snapshot, execution_progress=progress)
    with pytest.raises(DirectingOutputError, match='专业任务执行依据不完整'):
        ChapterBudget.for_task(task, 900)
