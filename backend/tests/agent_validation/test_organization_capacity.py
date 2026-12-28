"""同一成员组经真实 Worker 整理，按提供方实收核对覆盖及恢复。"""
from hashlib import sha256
import json
import sqlite3
from uuid import uuid4

import pytest

from .controlled import BACKEND, CHAPTER, provider, wait_for, workload
from .test_admission import MODEL
from .test_shooting_batch import data


def batch(request):
    return json.loads(request['messages'][1]['content'])['organization_members']


def independent(request):
    decisions = [dict(member=item['id'], outcome='independent', evidence=item['excerpt'])
                 for item in batch(request)]
    return json.dumps(dict(groups=[], decisions=decisions))


@pytest.mark.parametrize('capacity,count,case', [
    (32000, 1, False), (13600, 3, False), (10000, 0, False), (13600, 3, True), (13600, 3, 'omit'),
    (13600, 3, 'resume-first'), (13600, 3, 'resume-failure'), (13600, 3, 'resume-merge'),
    (13600, 3, 'resume-middle'), (13600, 3, 'resume-conflict'), (13600, 3, 'changed'),
])
def test_organization_capacity(capacity, count, case):
    run_capacity(capacity, count, case)


def run_capacity(capacity, count, case, endpoint=None):
    assert not (BACKEND / '.env').exists()
    answers = [('{"clues":[]}', 'stop')] + [(independent, 'stop')] * 5
    resume = str(case).startswith('resume')
    retry = case in (True, 'resume-failure', 'resume-middle', 'changed')
    if case == 'omit':
        answers[2] = ('{"groups":[]}', 'stop')
        answers[4] = ('{"groups":[]}', 'stop')
    elif retry:
        answers[2] = ('', 400)
    answers = iter(answers)
    with workload(answers, endpoint, endpoint, provider_handler=provider) as (client, database, receipts, launch):
        task, path, query, before, members, overview = organize(client, capacity)
        if resume:
            stop, sent = {'resume-first': ('call-3', 2), 'resume-middle': ('call-4', 3)}.get(
                case, ('organization-merge', 4))
            interrupted = launch(interrupt=stop)
            assert interrupted.wait(timeout=45) == 81
            assert len(receipts) == sent
            with sqlite3.connect(database) as db:
                progress, = db.execute('SELECT execution_progress FROM tasks WHERE id=?', (task,)).fetchone()
                state = json.loads(progress)
                batches = state['objects']['organization']['batches']
                assert len(batches) == len(receipts) - 1 - int(retry)
                if case == 'resume-conflict':
                    batches['1'] = batches['0']
                    db.execute('UPDATE tasks SET execution_progress=? WHERE id=?', (json.dumps(state), task))
        worker = launch()
        result = '/api/v1/film/tasks/' + task
        wait_for(worker, lambda: data(client.get(result + '/status'))['status'] in ('failed', 'succeeded'))
        outcome = data(client.get(result + '/result'))
        opened = overview()
        requests = [row['request'] for row in receipts[1:]]
        sizes = [len(json.dumps(req, ensure_ascii=False, separators=(',', ':')).encode()) for req in requests]
        print(task, sizes, outcome['error'], opened['report'])
        if case == 'resume-conflict':
            assert outcome['status'] == 'failed' and '待核' in outcome['error']
            assert len(receipts) == 4 and opened['items'] == before
            with sqlite3.connect(database) as db:
                stored, = db.execute('SELECT execution_progress FROM tasks WHERE id=?', (task,)).fetchone()
                assert json.loads(stored)['objects']['organization'] == state['objects']['organization']
            return
        assert outcome['status'] == 'succeeded'
        if count == 3:
            completed = outcome['result']['organization_batches']
            assert [set(row['members']) for row in completed] == [
                {item['id'] for item in batch(record['request'])} for record in receipts[1:4] if record['http'] == 200]
        if case == 'omit':
            assert completed[1]['missing'] == completed[1]['members']
            assert {item['scene'] for item in opened['report']['entries'] if item['reason'] == 'unfinished'} == {'a', 'c'}
            return
        assert len(requests) == count and all(size <= capacity for size in sizes)
        if count:
            assert outcome['usage']['plan']['requests'] == count + 1
        else:
            assert len(receipts) == 1
            assert set(outcome['result']['omitted']) == set(members)
        assert opened['items'] == before
        assert {item['id'] for item in opened['report']['entries']} == set(members)
        child = None
        if retry:
            failed = {row['id'] for row in batch(requests[1])}
            assert {item['id'] for item in opened['report']['entries'] if item['reason'] == 'failed'} == failed
            assert outcome['result']['batch_failures'] == [dict(members=sorted(failed), reason='http_400')]
            if case == 'changed':
                target = next(row['id'] for row in batch(requests[0]) if row['scene'] == 'a')
                edit = dict(story_id=target, member_id=target, appearance_id='default', task_id=None, description='木柄红伞')
                change = dict(revision=data(client.get(path, params=query))['revision'], decisions={},
                              expected_impact={}, shared_descriptions=[edit])
                data(client.post(path + '/cross-scene-objects', params=query, json=change))
            retry_path = path + '/object-organization/' + task + '/retry'
            renewed = data(client.post(retry_path, params=query))
            child, = renewed['organization_tasks']
            wait_for(worker, lambda: overview()['report']['id'] == child)
            opened = overview()
            print('retry', child, opened['report'])
            if case == 'changed':
                assert sorted(''.join(sorted(item['scene'] for item in batch(row['request'])))
                              for row in receipts[4:]) == ['ab', 'ac']
                assert data(client.get('/api/v1/film/tasks/' + child + '/result'))['result']['reused_batches'] == 1
                assert {item['reason'] for item in opened['report']['entries']} == {'independent'}
                latest = data(client.get(path, params=query))
                assert latest['appearances'][target]['default']['description'] == '木柄红伞'
                return
            assert len(receipts) == 5
            assert {row['id'] for row in batch(receipts[-1]['request'])} == failed
        assert {item['reason'] for item in opened['report']['entries']} == {'independent' if count else 'capacity'}
        if count == 3:
            assert {''.join(sorted(row['scene'] for row in batch(req))) for req in requests} == {'ab', 'ac', 'bc'}
        return task, child


@pytest.mark.parametrize('basis', ['duplicate', 'detail', 'related'])
def test_non_identity_proposal_cannot_bridge_batches(basis):
    from app.core.contracts.directing.scene_objects import StoryGroup
    from app.services.chapters.storyboard_batches import combine

    def group(a, b, relation):
        return StoryGroup(members=[a, b], evidence='同一场景', links=[
            dict(left=a, right=b, basis=relation, left_quote='红伞落地。', right_quote='红伞滚动。')])

    first = group('a', 'b', 'continuity')
    assert len(combine([first, group('b', 'c', basis)])) == 2
    forged = first.model_copy(update={'links': group('a', 'c', 'continuity').links})
    assert len(combine([forged, group('b', 'c', 'action')])) == 2
    valid, = combine([first, group('b', 'c', 'action')])
    assert valid.members == ['a', 'b', 'c']


def test_pair_planning_bounds_remaining_work():
    from app.services.chapters.storyboard_batches import requests

    items = [dict(id=str(i), scene=str(i), kind='prop', fresh=True) for i in range(11)]
    context = [dict(scene=item['scene'], text='风' * 100) for item in items]
    omitted = set()
    batches = list(requests(items, context, 1100, omitted))
    assert 0 < len(batches) <= 12
    assert omitted


@pytest.mark.parametrize('guard', ['manual', 'identity', 'quote'])
def test_cross_batch_evidence_survives_only_with_compatible_endpoints(guard):
    from app.core.contracts.directing.scene_objects import StoryGroup
    from .test_organization_preview import scenario
    from app.models.task import Task
    from app.services.chapters.storyboard_batches import combine
    from app.services.chapters.storyboard_organization import draft_scene_context, preview
    from app.services.chapters.storyboards import read_draft

    row, members = scenario()
    if guard == 'identity':
        members['a']['source_identity_id'] = 'first'
        members['c']['source_identity_id'] = 'second'
    if guard == 'manual':
        row.organization_state = dict(separate=[dict(stories=['a', 'c'], basis={})])

    def proposal(a, b):
        right = members['a' if guard == 'quote' and b == 'c' else b]['excerpt']
        return StoryGroup(members=[a, b], evidence='红伞', links=[
            dict(left=a, right=b, basis='continuity', left_quote=members[a]['excerpt'], right_quote=right)])

    groups = combine([proposal('a', 'b'), proposal('b', 'c')])
    result = dict(participants=list(members))
    before = read_draft(row)
    positions = {key: (key, key, 'default') for key in members}
    projected = preview(row, Task(id='task', input_snapshot={}), members, groups, result,
                        draft_scene_context(before), positions, [])
    assert read_draft(row) == before
    stories = {item['id']: item['story'] for item in projected}
    assert stories['a'] != stories['c']
    if guard == 'quote':
        assert result['links'][1]['missing'] == ['c']
    else:
        assert all(not link['effective'] for link in result['links'])


def organize(client, capacity):
    client.patch(MODEL, json=dict(capability_profile=dict(max_input_tokens=capacity))).raise_for_status()
    path = CHAPTER + '/storyboard-drafts/' + str(uuid4())
    query = dict(project_id='project')
    names = ['红伞', '蓝帽', '白鞋']
    raw = ''.join(name + '落地。' + '风' * 495 for name in names)
    data(client.patch(CHAPTER, json=dict(raw_text=raw,
                                        expected_basis_version=data(client.get(CHAPTER))['basis_version'])))
    scenes = [dict(id=key, title=key, span=dict(start=i * 500, end=i * 500 + 500)) for i, key in enumerate('abc')]
    draft = data(client.put(path, params=query, json=dict(revision=0, source_version=sha256(raw.encode()).hexdigest(),
                                                        stage='configure', scenes=scenes)))
    client.headers['X-Storyboard-Window'] = str(uuid4())
    data(client.post(path + '/editor', params=query, json=dict(action='open')))
    for key, name in zip('abc', names, strict=True):
        body = dict(revision=draft['revision'], scene_id=key, scope='object', object_id='new',
                    choices={'new': None}, object_kind='prop', object_action='add', object_name=name,
                    object_span=dict(start=0, end=5))
        draft = data(client.put(path + '/context', params=query, json=body))

    def overview():
        return data(client.get(path + '/cross-scene-objects', params=query))

    before = overview()['items']
    members = {row['candidate']['id']: row['task_id'] for row in before}
    body = dict(request_id=str(uuid4()), revision=draft['revision'], scope='all', members=members, visible=members)
    task, = data(client.post(path + '/object-organization', params=query, json=body))['organization_tasks']
    return task, path, query, before, members, overview
