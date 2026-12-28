"""公开批量提取受理、跨场竞争和累计回读。"""
from hashlib import sha256
from uuid import uuid4

from .controlled import BACKEND, CHAPTER, provider, workload


def data(response):
    assert response.is_success, response.text
    return response.json()['data']


def prepare(client, raw='红伞落地。蓝帽落地。绿鞋落地。', *, width=5, keys=None):
    data(client.patch(CHAPTER, json=dict(raw_text=raw,
                                        expected_basis_version=data(client.get(CHAPTER))['basis_version'])))
    keys = keys or 'abcde'[:len(raw) // width]
    scenes = [dict(id=key, title=key, span=dict(start=i * width, end=(i + 1) * width)) for i, key in enumerate(keys)]
    path = CHAPTER + '/storyboard-drafts/' + str(uuid4())
    draft = data(client.put(path, params=dict(project_id='project'),
                            json=dict(revision=0, source_version=sha256(raw.encode()).hexdigest(),
                                      stage='configure', scenes=scenes)))
    client.headers['X-Storyboard-Window'] = str(uuid4())
    data(client.post(path + '/editor', params=dict(project_id='project'), json=dict(action='open')))
    return path, dict(revision=draft['revision'], request_id=str(uuid4()), targets={'a': None})


def test_submission_identity_includes_disjoint_targets():
    assert not (BACKEND / '.env').exists()
    with workload(iter([]), provider_handler=provider) as (client, _, receipts, _):
        path, body = prepare(client)

        def submit(payload):
            return client.post(path + '/object-batch', params=dict(project_id='project'), json=payload)

        # 第二场受理失败时，第一场、线索和整理也必须随该事务回滚。
        invalid = dict(body, targets={'a': None, 'absent': None})
        for _ in range(2):
            rejected = submit(invalid)
            assert rejected.status_code == 409 and '当前场次' in rejected.text
            reopened = data(client.get(path, params=dict(project_id='project')))
            assert not reopened['object_task_ids'] and not reopened['clue_tasks']
        original = data(submit(body))
        assert data(submit(body))['object_task_ids'] == original['object_task_ids']
        changed = submit(dict(body, targets={'b': None}))
        assert changed.status_code == 409, changed.text
        assert data(submit(body))['object_task_ids'] == original['object_task_ids']
        assert not receipts


def test_parallel_extractions_share_one_operation():
    from .test_submission_race import competing_drafts, race
    import json
    import os
    from threading import Event
    from tests.isolated_mysql import TARGET_ENV
    from .controlled import wait_for
    from .test_shooting_organization_baseline import answers

    assert not (BACKEND / '.env').exists()
    release = Event()
    order = []

    def extract(request):
        line = json.loads(request['messages'][-1]['content'])['script_text']
        order.append(line)
        if len(order) == 1:
            assert release.wait(30)
        prop = dict(kind='prop', name=line[:2], excerpt=line[:2], description='旧物')
        return [({'content': json.dumps(dict(objects=[prop]))}, 'stop')]

    def replies():
        organization = answers('all')
        yield next(organization)
        yield extract, 'chunks'
        yield extract, 'chunks'
        yield from organization

    with workload(replies(), provider_handler=provider, mysql=bool(os.getenv(TARGET_ENV)), competing_users=True) as (client, _, receipts, launch):
        paths, body = competing_drafts(client, generation=False)
        path, accepted = race(client, paths, body, '/object-batch')
        query = dict(project_id='project')

        def submit():
            return data(client.post(path + '/object-batch', params=query, json=body))

        replay = submit()
        tasks = accepted['object_task_ids']
        assert tasks.keys() == {'a', 'b'} and replay['object_task_ids'] == tasks
        clue, = accepted['clue_tasks']
        assert replay['clue_tasks'] == accepted['clue_tasks']
        assert replay['organization_tasks'] == accepted['organization_tasks']
        assert not receipts

        def read(task, kind='status'):
            return data(client.get('/api/v1/film/tasks/' + task + '/' + kind))

        worker = launch()
        try:
            wait_for(worker, lambda: len(order) == 2)
            assert set(order) == {'红伞落地。', '蓝帽落地。'}
            assert read(clue)['status'] == 'succeeded'
            slow, fast = [tasks['a' if line.startswith('红') else 'b'] for line in order]
            wait_for(worker, lambda: read(fast)['status'] == 'succeeded')
            assert read(slow)['status'] == 'running'
            assert len(receipts) == 3
        finally:
            release.set()
        def report():
            return data(client.get(path + '/cross-scene-objects', params=query)).get('report')

        wait_for(worker, report)
        organization = report()['id']
        outcomes = [read(task, 'result') for task in (clue, fast, slow, organization)]
        print(clue, fast, slow, organization)
        sizes = [len(json.dumps(r['request'], ensure_ascii=False, separators=(',', ':')).encode()) for r in receipts]
        for outcome, size in zip(outcomes, (sizes[0], sizes[2], sizes[1], sum(sizes[3:])), strict=True):
            assert outcome['usage']['plan']['estimated_input'] == sum(sizes)
            assert sum(s['estimated_input'] for s in outcome['usage']['stages'].values()) == size
        for expected, outcome in zip((1, 1, 1, 3), outcomes, strict=True):
            print(outcome['status'], outcome['usage'], outcome['error'])
            assert outcome['status'] == 'succeeded'
            stages = outcome['usage']['stages']
            assert sum(stage['requests'] for stage in stages.values()) == expected
            assert outcome['usage']['plan']['tools'] == outcome['usage']['plan']['corrections'] == 1
            assert outcome['usage']['plan']['requests'] == len(receipts) == 6
        assert [row['result']['objects'][0]['name'] for row in outcomes[1:3]] == [order[1][:2], order[0][:2]]
        assert submit()['object_task_ids'] == tasks
        assert data(client.get(path, params=query))['object_task_ids'] == tasks and len(receipts) == 6
