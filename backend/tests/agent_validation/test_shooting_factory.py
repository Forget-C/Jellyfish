"""F719。回环提供方根据本轮工具实收取材，逐项采用后再从同一初态组合。"""
from contextlib import closing
from hashlib import sha256
import json
import sqlite3
from time import monotonic
from uuid import uuid4

from tests.simplification_baseline import BACKEND, workload
from .shooting_comparison import split_parts, summary
from .controlled import CHAPTER, provider, task_cap
from .test_admission import execute
from .test_script_batches import roster, setup_script

TEXT = '清晨，工厂空无一人，远处一声汽笛。'


def observe(receipts, case):
    """在同一回环边界记录所有 POST，包括意外的非文本制作请求。"""
    class Endpoint(provider(receipts, case)):
        def do_POST(self):
            case.paths.append(self.path)
            super().do_POST()
    return Endpoint


class Replies:
    def __init__(self):
        self.paths = []
        self.queue = [roster(TEXT)]

    def __next__(self):
        return self.queue.pop(0)


def lookup(request):
    tool, = request['tools']
    return [dict(type='function', id='read', function=dict(name=tool['function']['name'], arguments='{}'))]


def propose(request):
    scope = json.loads(request['messages'][-1]['content'])
    print('反馈', scope, flush=True)

    def decide(part):
        text = part['scenes'][0]['items'][0]['text']
        style = part['requirements'].get('visual_style')
        row = dict(target=part['target'], excerpt=text, status='candidate')
        if 'art' in part:
            row['text'] = style + '线条保留' + part['art']['place']['description'] + '，' + text[:2] + '侧光照空厂'
        elif 'camera' in part:
            row['text'] = style + '固定全景交代' + text.split('，')[1]
        else:
            row['text'] = text.split('，')[-1] + '前后留白'
            row['sound'] = dict(layers=row['text'])
        return row

    answer = {key: decide(part) for key, part in scope['parts'].items()} if 'parts' in scope else decide(scope)
    return json.dumps(answer, ensure_ascii=False)


def data(response):
    assert response.is_success, response.text
    return response.json()['data']


def test_factory():
    factory(None)


def test_insufficient_direction_requests():
    factory('tight')


def factory(route):
    assert not (BACKEND / '.env').exists()
    replies = Replies()
    with workload(replies, worker_env=task_cap(1 if route == "tight" else None),
                  provider_handler=observe) as (client, database, receipts, launch):
        worker = launch()
        read, _ = setup_script(client, worker, TEXT)
        scene = dict(id='mill', location='工厂', items=[dict(id='dawn', kind='action', text=TEXT)])
        chapter = data(client.patch(CHAPTER, json=dict(expected_basis_version=read()['basis_version'],
                                                       structured_script=dict(scenes=[scene]))))
        assert chapter['structured_script']['identity_basis']['status'] == 'confirmed'
        data(client.post('/api/v1/studio/entities/scene', json=dict(
            id='old', project_id='project', name='老厂区', spatial_layout='东门接后廊')))
        project = data(client.patch('/api/v1/studio/projects/project', json=dict(
            unify_style=True, visual_style='动漫', style='水墨画', creative_direction='克制', sound_requirements='暴雨轰鸣')))
        assert project['unify_style'] and project['sound_requirements'] == '暴雨轰鸣'
        assert len(receipts) == 1
        singles = dict(art=dict(target='mill', art_place='old'), camera=dict(target='mill', camera=True),
                       sound=dict(target='dawn', sound=True))
        for role, selection in (singles.items() if route is None else []):
            run(client, chapter, project, replies, receipts, worker, selection, {role})
        mode = 'split' if route == 'split' else 'combined'
        combined = dict(target='dawn', collaboration=mode, art_place='old')
        task = run(client, chapter, project, replies, receipts, worker, combined, set(singles), route)
        with closing(sqlite3.connect(database)) as db:
            progress, interaction = db.execute(
                'SELECT execution_progress, storyboard_interaction FROM tasks WHERE id=?', (task,)).fetchone()
        assert interaction is None and progress
        calls = json.loads(progress).get('calls', {})
        # 身份准备首笔另计。逐笔按最终请求摘要核对，拆分并行时不依赖字典顺序。
        by_digest = {record['digest']: record for record in calls.values()}
        rows = receipts[-(6 if route == 'split' else 2):] if route != 'tight' else []
        assert len(rows) == len(calls) == len(by_digest)
        for row in rows:
            payload = json.dumps(row['request'], ensure_ascii=False, separators=(',', ':')).encode()
            record = by_digest[sha256(payload).hexdigest()]
            assert record['operation'] == task and record['status'] == 'received'
            assert record['input'] == len(payload) and record['output'] == row['request']['max_tokens']
            assert record['settled']['requests'] == 1
        if route == 'tight':
            assert len(receipts) == 1
            return
        count = 9 if route is None else 7 if mode == 'split' else 3
        assert replies.paths == ['/v1/chat/completions'] * count
        assert not replies.queue and len(receipts) == count


def run(client, chapter, project, replies, receipts, worker, selection, roles, route=None):
    path = CHAPTER + '/shooting-plans/' + str(uuid4())
    token = str(uuid4())
    save = dict(edit_token=token, name='清晨', basis_version=chapter['basis_version'])
    requirements = dict(visual_style=project['visual_style'], creative_direction=project['creative_direction'])
    data(client.put(path, json=dict(save, revision=0, direction=dict(statement='交代清晨的空厂'),
                                    requirements=requirements)))
    initial = data(client.get(path))
    assert initial['revision'] == 1
    before = len(receipts)
    replies.queue.extend([(lookup, 'tool_calls'), (propose, 'stop')] * (3 if route == 'split' else 1))
    body = dict(edit_token=token, request_id=str(uuid4()), revision=1, **selection)
    if len(roles) > 1:
        missing = dict(body, request_id=str(uuid4()), art_place='unknown')
        assert client.post(path + '/direction-tasks', json=missing).status_code == 422
    started = monotonic()
    accepted = client.post(path + '/direction-tasks', json=body)
    data(accepted)
    task = execute(client, worker, accepted)
    if route == 'tight':
        assert task['status'] == 'failed' and '剩余请求不足' in task['error'], task
        assert len(receipts) == before and data(client.get(path)) == initial
        return task['task_id']
    assert task['status'] == 'succeeded' and task['task_id'] == data(accepted)['task_id']
    usage = task['usage']['plan']
    print('任务', task['task_id'], roles, usage, '提交至回执毫秒', round((monotonic()-started)*1000))
    rows = receipts[before:]
    summary(route, rows, task, monotonic() - started, 6)
    split = selection.get('collaboration') == 'split'
    pairs = 3 if split else 1
    first, second = rows[:2]
    assert usage['requests'] == 2 * pairs and usage['tools'] == pairs and usage['corrections'] == 0
    for receipt in rows:
        assert receipt['http'] == 200
        request = receipt['request']
        assert '暴雨轰鸣' not in json.dumps(request, ensure_ascii=False)
        assert [t['function']['name'] for t in request['tools']] == ['read_direction_scope']
    if split:
        result = task['result']['parts']
        scope, proposal = split_parts(rows, task['result'], roles)
    else:
        instruction = first['request']['messages'][0]['content']
        assert {k for k in ('art', 'camera', 'sound', 'blocking', 'performance', 'objects', 'editing', 'direction')
                if k + '：' in instruction} == roles
        call, = first['response']['choices'][0]['message']['tool_calls']
        feedback = second['request']['messages'][-1]
        assert feedback['role'] == 'tool' and feedback['tool_call_id'] == call['id']
        assert call['function'] == dict(name='read_direction_scope', arguments='{}')
        scope = json.loads(feedback['content'])
        choice = second['response']['choices'][0]
        assert choice['finish_reason'] == 'stop'
        proposal = json.loads(choice['message']['content'])
        result = task['result']
        if len(roles) > 1:
            scope, result = scope['parts'], result['parts']
        else:
            role, = roles
            scope, result, proposal = {role: scope}, {role: result}, {role: proposal}
    assert set(scope) == set(result) == set(proposal) == roles
    assert data(client.get(path)) == initial
    direction = dict(statement='交代清晨的空厂', decisions={})
    assert initial['direction'] == direction
    for role, row in result.items():
        part = scope[role]
        item, = part['scenes'][0]['items']
        assert item['text'] == TEXT and item['participants'] == []
        if role != 'sound':
            assert [obj['source'] for obj in part[role]['objects']] == ['location']
            assert part[role]['designs'] == part[role]['looks'] == []
            assert part['requirements']['visual_style'] == '动漫'
        assert not any(key in part for key in ('blocking', 'performance', 'objects'))
        assert part['requirements'] == (dict(creative_direction='克制') if role == 'sound' else requirements)
        assert row['status'] == 'candidate' and row['excerpt'] == TEXT
        assert row['target'] == part['target'] == ('dawn' if role == 'sound' else 'mill')
        assert row['text'] == proposal[role]['text']
        if role == 'art':
            assert part['art']['place']['id'] == 'old' and '东门接后廊' in row['text'] and '清晨侧光' in row['text']
            direction[role] = dict(mill=dict(text=row['text'], place_id='old'))
        elif role == 'camera':
            assert '固定全景交代工厂空无一人' in row['text']
            direction[role] = dict(mill=dict(text=row['text'], video_ratio=''))
        else:
            assert row['sound']['layers'] == '远处一声汽笛。前后留白'
            direction[role] = dict(dawn=row['sound'])
    adopt = dict(save, revision=1, direction=direction, direction_task_id=task['task_id'])
    if len(roles) > 1:
        wrong = dict(direction, art=dict(mill=dict(direction['art']['mill'], place_id='')))
        assert client.put(path, json=dict(adopt, direction=wrong)).status_code == 409
    data(client.put(path, json=adopt))
    reopened = data(client.get(path))
    assert reopened['revision'] == 2 and reopened['direction'] == direction
    assert reopened['requirements'] == initial['requirements']
    assert reopened['production_objects'] == initial['production_objects']
    again = dict(body, revision=2, request_id=str(uuid4()))
    assert client.post(path + '/direction-tasks', json=again).status_code == 409
    if roles == {'art'}:
        change = dict(again, request_id=str(uuid4()), target='dawn', collaboration='combined', art_place='')
        assert client.post(path + '/direction-tasks', json=change).status_code == 409
    assert len(receipts) == before + 2 * pairs
    return task['task_id']
