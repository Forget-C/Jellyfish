"""全章线索、场内对象与独立任务回执。"""
import pytest


def test_clue_reclaim_obeys_accepted_and_runtime_limits():
    from app.models.task import Task
    from app.services.directing.task_budget import BudgetExceeded, ChapterBudget

    task = Task(id='clues', kind='directing_chapter_clues', target_type='storyboard_clues',
                target_id='draft', input_snapshot={'clue_limits': dict(requests=16, seconds=600)},
                storyboard_interaction={'budget_usage': {'requests': 5}})
    budget = ChapterBudget.for_task(task, 600)
    assert (budget.requests, budget.limit_seconds) == (6, 180)
    budget.start_request(['末批'])
    with pytest.raises(BudgetExceeded, match='请求次数已达上限'):
        budget.start_request(['查证后再次推理'])
    task.execution_state = {'used_seconds': 180}
    with pytest.raises(TimeoutError):
        ChapterBudget.for_task(task, 600).start_request(['超时'])
    task.input_snapshot['clue_limits'] = dict(requests=2, seconds=60)
    budget = ChapterBudget.for_task(task, 45)
    assert (budget.requests, budget.limit_seconds) == (2, 45)


@pytest.mark.parametrize('case', ['hit', 'empty', 'failed', 'stale'])
def test_chapter_clue_delivery(case):
    run_clue_delivery(case)


def run_clue_delivery(case, endpoint=None):
    from hashlib import sha256
    import json
    from threading import Event
    from uuid import uuid4

    from .controlled import BACKEND, CHAPTER, provider, wait_for, workload
    from .test_admission import execute

    assert not (BACKEND / '.env').exists()
    texts = ['台边摆着一把旧椅子。', '他举起旧椅子。', '窗外天亮。']
    raw = ''.join(texts)
    version = sha256(raw.encode()).hexdigest()
    scenes = [dict(id=key, title=key, span=dict(start=raw.index(text), end=raw.index(text) + len(text)))
              for key, text in zip('abc', texts, strict=True)]
    clue = dict(summary='后场举椅', evidence=[dict(scene_id='a', excerpt='旧椅子'),
                                             dict(scene_id='b', excerpt='举起旧椅子')])
    prop = dict(kind='prop', name='旧椅子', excerpt='旧椅子', description='木椅')
    if case == 'failed':
        clue['evidence'][0]['excerpt'] = '举起旧椅子'
    clues = [] if case == 'empty' else [clue]

    release = Event()

    def hold_window(_request):
        assert release.wait(30)
        return '{"clues":[]}'

    def answers():
        first = True
        while True:
            if receipts[-1]['request'].get('stream'):
                yield [({'content': json.dumps(dict(objects=[prop]))}, 'stop')], 'chunks'
            else:
                yield json.dumps(dict(clues=clues)) if first else hold_window, 'stop'
                first = False

    with workload(answers(), endpoint, endpoint, provider_handler=provider) as (client, _, receipts, launch):
        def data(response):
            assert response.is_success, response.text
            return response.json()['data']

        path = CHAPTER + '/storyboard-drafts/' + str(uuid4())
        query = dict(project_id='project')

        def reopen():
            return data(client.get(path, params=query))

        def extract():
            return client.post(path + '/objects', params=dict(query, request_id=str(uuid4()), scene_id='a'))

        data(client.patch(CHAPTER, json=dict(raw_text=raw,
                                            expected_basis_version=data(client.get(CHAPTER))['basis_version'])))
        data(client.put(path, params=query, json=dict(revision=0, source_version=version,
                                                      stage='configure', scenes=scenes)))
        assert reopen()['object_clue_scope'] == list('abc') and not receipts

        def edit_window():
            note = dict(id='window', policy_version=2, kind='explanation', source_version=version,
                        excerpt=texts[2], **scenes[2]['span'], text='窗外仍是同一工位')
            data(client.patch(CHAPTER, json=dict(source_explanations=[note],
                                                expected_basis_version=data(client.get(CHAPTER))['basis_version'])))
            draft = reopen()
            edit = dict(revision=draft['revision'], version=draft['explanation_update']['version'], expected_impact={})
            data(client.post(path + '/source-explanations', params=query, json=edit))

        first = extract()
        data(first)
        task, = reopen()['clue_tasks']
        if case == 'stale':
            edit_window()
        worker = launch()
        outcome = execute(client, worker, first)
        result = data(client.get('/api/v1/film/tasks/' + task + '/result'))
        print(task, result['usage'], outcome['error'], [r['request'].get('stream') for r in receipts])
        assert outcome['status'] == 'succeeded', outcome['error']
        assert outcome['result']['objects'][0]['excerpt'] == '旧椅子'
        assert result['usage']['plan']['requests'] == len(receipts)
        requests = sum(stage['requests'] for stage in result['usage']['stages'].values())
        if case == 'stale':
            assert result['status'] == 'failed' and len(receipts) == 1 and requests == 0
            assert reopen()['object_clue_scope'] == list('abc')
            return
        assert len(receipts) == 2 and requests == 1
        if case == 'failed':
            assert result['status'] == 'failed' and reopen()['clue_tasks'] == {task: 'failed'}
        else:
            assert result['result']['clues'] == clues and not reopen()['clue_tasks']
        if case != 'hit':
            assert json.loads(receipts[1]['request']['messages'][-1]['content'])['chapter_clues'] == []
            return task, data(first)['task_id']
        system = receipts[0]['request']['messages'][0]['content']
        assert '模型请求 0/6' in system and '/180 秒' in system
        assert reopen()['object_clue_scope'] == []
        repeated = execute(client, worker, extract())
        assert repeated['status'] == 'succeeded'
        assert repeated['usage']['plan']['requests'] == 1
        assert data(client.get('/api/v1/film/tasks/' + task + '/result'))['usage']['plan']['requests'] == 2
        assert len(receipts) == 3
        edit_window()
        assert reopen()['object_clue_scope'] == ['c'] and len(receipts) == 3
        accepted = extract()
        try:
            status = data(client.get('/api/v1/film/tasks/' + data(accepted)['task_id'] + '/status'))
            assert status['stage'] != 'waiting_chapter_clues'
            assert execute(client, worker, accepted)['status'] == 'succeeded'
        finally:
            release.set()
        wait_for(worker, lambda: not reopen()['clue_tasks'])
        assert len(receipts) == 5
        inputs = [json.loads(row['request']['messages'][-1]['content']) for row in receipts]
        updated, = [item['chapter_scenes'] for item in inputs[3:] if 'chapter_scenes' in item]
        assert [item['scene_id'] for item in updated] == ['c']
        for item in inputs[1:]:
            if 'chapter_scenes' in item:
                continue
            assert item['chapter_clues'] == [clue]
