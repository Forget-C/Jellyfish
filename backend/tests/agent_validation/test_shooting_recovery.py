"""F721。每个障碍单独建案，回环提供方只根据实际工具反馈回答。"""
from contextlib import contextmanager
from io import BytesIO
import json
from time import monotonic
from uuid import uuid4

import pytest
from PIL import Image

from tests.simplification_baseline import BACKEND, workload
from .shooting_comparison import split_parts, summary
from .controlled import CHAPTER
from .test_admission import MODEL, execute
from .test_script_batches import setup_script
from .test_shooting_factory import Replies, data, lookup, observe

TEXT = '走廊尽头的人转身，铃声响起。'
CAMERA = dict(target='hall', camera=True)
TEAM = dict(target='turn', collaboration='combined')


class Case:
    def __init__(self, client, worker, receipts, basis, queue, route=None):
        self.route = route
        self.initial = len(receipts)
        self.client, self.worker, self.receipts = client, worker, receipts
        self.path = CHAPTER + '/shooting-plans/' + str(uuid4())
        self.save = dict(edit_token=str(uuid4()), name='走廊', basis_version=basis)
        self.queue = queue
        self.total = 0

    def read(self):
        return data(self.client.get(self.path))

    def write(self, revision, **changes):
        return self.client.put(self.path, json=dict(self.save, revision=revision, **changes))

    def submit(self, selection):
        return self.client.post(self.path + '/direction-tasks', json=dict(
            edit_token=self.save['edit_token'], request_id=str(uuid4()), revision=self.read()['revision']) | selection)

    def lost_receipt(self, selection):
        # 丢弃受理响应正文，只从任务列表和回执找回同一个操作。
        request_id = str(uuid4())
        body = dict(selection, edit_token=self.save['edit_token'], revision=1, request_id=request_id)
        with self.client.stream('POST', self.path + '/direction-tasks', json=body) as response:
            assert response.is_success
        tasks = '/api/v1/film/tasks'
        page = data(self.client.get(tasks, params=dict(target_type='shooting_direction',
                                                       target_id=self.path.split('/')[-1])))
        row, = page['items']
        result = self.client.get(tasks + '/' + row['task_id'] + '/result')
        assert data(result)['metadata']['collaboration_request'] == request_id
        return result

    def run(self, selection, answer, finish='stop', *, interrupt=False):
        started = monotonic()
        start = len(self.receipts)
        split = selection == TEAM and self.route in ('split', 'adaptive')
        if split:
            selection = dict(selection, collaboration='split')
        pairs = 3 if split and self.read()['revision'] == 1 else 1
        self.queue.extend([(lookup, 'tool_calls'), (answer, finish)] * pairs)
        accepted = self.lost_receipt(selection) if interrupt else self.submit(selection)
        data(accepted)
        task = execute(self.client, self.worker, accepted)
        print(task['task_id'], task['result'], task['usage']['plan'], '等待毫秒', round((monotonic()-started)*1000))
        rows = self.receipts[start:]
        summary(self.route, self.receipts[self.initial:], task, monotonic() - started, 8)
        first, last = rows[:2]
        assert first['http'] == last['http'] == 200
        for receipt in (first, last):
            assert [t['function']['name'] for t in receipt['request']['tools']] == ['read_direction_scope']
        call, = first['response']['choices'][0]['message']['tool_calls']
        assert call['function'] == dict(name='read_direction_scope', arguments='{}')
        feedback = last['request']['messages'][-1]
        assert feedback['role'] == 'tool' and feedback['tool_call_id'] == call['id']
        assert last['response']['choices'][0]['finish_reason'] == finish
        self.total += 2 * pairs
        assert task['status'] == 'succeeded' and task['task_id'] == data(accepted)['task_id']
        usage = task['usage']['plan']
        assert usage['requests'] == self.total == usage['tools'] * 2
        assert usage['corrections'] == 0
        evidence = json.loads(feedback['content'])
        if split:
            roles = {'art', 'camera', 'sound'} if pairs == 3 else {'camera'}
            parts, proposed = split_parts(rows, task['result'], roles)
            evidence = dict(parts=parts)
            for role, result in task['result']['parts'].items():
                if result['status'] != 'failed':
                    assert proposed[role]['text'] == result['text']
        for part in evidence.get('parts', {'single': evidence}).values():
            assert part['scenes'][0]['items'][0]['text'] == TEXT
        return task, evidence


@pytest.fixture(scope='module')
def chapter():
    with shooting_chapter() as prepared:
        yield prepared


@contextmanager
def shooting_chapter(**environment):
    assert not (BACKEND / '.env').exists()
    replies = Replies()
    person = dict(unit=1, name='林渡', excerpt='林渡', reason='直接出现', attributes=dict(kind='person'))
    replies.queue = [(json.dumps(dict(identities=[person])), 'stop')]
    with workload(replies,
                  isolated_images=True, provider_handler=observe, **environment) as (client, _, receipts, launch):
        worker = launch()
        read, _ = setup_script(client, worker, '林渡。' + TEXT + '灯灭。')
        scene = dict(id='hall', location='走廊', requirements='不可露脸',
                     participants=[dict(id='visitor', name='林渡', object_id='lin', position='门后')],
                     items=[dict(id='turn', kind='action', text=TEXT, participant_ids=['visitor'])])
        later = dict(id='later', items=[dict(id='end', kind='action', text='灯灭。')])
        script = dict(objects=[dict(id='lin', name='林渡', origin='manual')], scenes=[scene, later])
        saved = data(client.patch(CHAPTER, json=dict(expected_basis_version=read()['basis_version'],
                                                     structured_script=script)))
        owner, = saved['structured_script']['identity_basis']['assignments']
        saved = data(client.patch(CHAPTER, json=dict(expected_basis_version=saved['basis_version'],
                                                     confirm_script_identities=[owner['key']])))
        assert len(receipts) == 1
        assert saved['structured_script']['identity_basis']['status'] == 'confirmed'
        yield client, worker, receipts, saved['basis_version'], replies


@pytest.fixture
def case(chapter):
    client, worker, receipts, basis, replies = chapter
    initial = len(receipts)
    replies.queue = []
    trial = Case(client, worker, receipts, basis, replies.queue)
    yield trial
    assert len(receipts) == initial + trial.total
    assert replies.paths == ['/v1/chat/completions'] * len(receipts) and not replies.queue


def scope(request):
    return json.loads(request['messages'][-1]['content'])


def proposal(part, text, status='candidate', **extra):
    return dict(target=part['target'], excerpt=part['scenes'][0]['items'][0]['text'], text=text,
                status=status, **extra)


def respond(request, decide):
    part = scope(request)
    if 'parts' in part:
        return json.dumps({role: decide(role, item) for role, item in part['parts'].items()})
    key, = [role for role in ('art', 'camera', 'sound') if role in part]
    return json.dumps(decide(key, part))


def test_split_interrupted_after_art(case):
    """第一项已校验，下一项遭明确拒绝。终态保留可单独采用的美术，不能自动补发。"""
    direction = dict(statement='隐去身份', decisions={})
    data(case.write(0, direction=direction))
    case.queue.extend([(lookup, 'tool_calls'),
                       (lambda request: json.dumps(proposal(scope(request), '冷色走廊')), 'stop'),
                       ('{}', 400)])
    case.total += 3
    task = execute(case.client, case.worker, case.submit(dict(TEAM, collaboration='split')))
    assert task['status'] == 'failed'
    assert task['result']['parts']['art']['status'] == 'candidate'
    assert task['metadata']['split'] and 'art' in task['metadata']['applicable_parts']
    assert task['metadata']['review_revision'] == 1
    assert [entry['http'] for entry in case.receipts[case.initial:]] == [200, 200, 400]
    assert case.read()['direction'] == direction
    art = dict(direction, art=dict(hall=dict(text='冷色走廊', place_id='')))
    data(case.write(1, direction=art, direction_task_id=task['task_id']))
    adopted = case.read()
    assert adopted['direction'] == art and adopted['revision'] == 2

    # S02e.7 J-02。只让分镜看到人工采用的部分，未完成的摄影不能冒充正式依据。
    shot = dict(item_ids=['turn'], picture='冷色走廊里背影转身', sound='铃声响起',
                intent='隐去身份', technique='固定远景', duration=4)
    case.queue.extend([(lookup, 'tool_calls'), (json.dumps(dict(shots=[shot])), 'stop'),
                       ('{"findings":[]}', 'stop')])
    case.total += 3
    draft = execute(case.client, case.worker, case.submit(dict(storyboard=True, target='hall')))
    assert draft['status'] == 'succeeded', draft.get('error')
    request = case.receipts[-2]['request']
    design = scope(request)['storyboard']['design']
    assert design['art'] == '冷色走廊' and 'camera' not in design
    assert case.read() == adopted
    saved = data(case.write(2, adopt_draft=draft['task_id']))
    assert case.read() == saved and saved['direction'] == art
    only, = saved['shots']
    assert only['picture'] == shot['picture'] and only['item_ids'] == ['turn']
    print(task['task_id'], draft['task_id'], saved['revision'])


def test_partial(case):
    direction = dict(statement='隐去身份', decisions={})
    data(case.write(0, direction=direction))

    def partial(request):
        def decide(key, part):
            if key == 'art':
                return proposal(part, '保留冷色走廊')
            if key == 'camera':
                return proposal(part, '缺通道尺寸，补宽度或改固定机位', 'blocked')
            return proposal(part, '铃声后留白')
        return respond(request, decide)

    task, feedback = case.run(TEAM, partial, interrupt=True)
    assert set(feedback['parts']) == {'art', 'camera', 'sound'}
    parts = task['result']['parts']
    assert parts['sound']['status'] == 'failed' and parts['camera']['status'] == 'blocked'
    assert parts['art']['status'] == 'candidate'
    assert '通道尺寸' in parts['camera']['text'] and '声音候选' in parts['sound']['text']
    assert case.read()['direction'] == direction
    art = dict(direction, art=dict(hall=dict(text=parts['art']['text'], place_id='')))
    invalid = dict(art, camera=dict(hall=dict(text='跟拍', video_ratio='')))
    assert case.write(1, direction=invalid, direction_task_id=task['task_id']).status_code == 409
    data(case.write(1, direction=art, direction_task_id=task['task_id']))
    manual = dict(case.read()['direction'], sound=dict(turn=dict(layers='铃声后留白')),
                  decisions=dict(hall='改用固定机位'))
    data(case.write(2, direction=manual))
    saved = case.read()['direction']

    def resume(request):
        return respond(request, lambda _, part: proposal(part, part['decisions']['hall']))

    follow, feedback = case.run(TEAM, resume)
    assert set(feedback['parts']) == {'camera'}
    assert feedback['parts']['camera']['camera']['environment'] == '保留冷色走廊'
    text = follow['result']['parts']['camera']['text']
    assert text == '改用固定机位'
    chosen = dict(saved, camera=dict(hall=dict(text=text, video_ratio='')))
    data(case.write(3, direction=chosen, direction_task_id=follow['task_id']))
    assert case.read()['direction'] == chosen
    assert case.submit(TEAM).status_code == 409


def test_manual_exception_during_generation(case):
    common = [dict(targets=['hall', 'later'], text='共同冷光')]
    initial = dict(statement='隐去身份', shared=common, decisions=dict(hall='本场暖光'))
    data(case.write(0, direction=initial))
    manual = dict(initial, camera=dict(hall=dict(text='人工固定背影', video_ratio='')))

    def delayed(request):
        def decide(key, part):
            if key == 'art':
                return proposal(part, part['decisions']['hall'])
            if key == 'camera':
                return proposal(part, '跟拍背影')
            # 两种分组均在最后一次反馈与提议之间改动摄影。
            data(case.write(1, direction=manual))
            return proposal(part, '留白', sound=dict(layers='留白'))
        return respond(request, decide)

    task, feedback = case.run(TEAM, delayed)
    assert set(task['metadata']['applicable_parts']) == {'art', 'sound'}
    assert '共同冷光' not in str(feedback)
    assert case.read()['direction'] == manual
    parts = task['result']['parts']
    approved = dict(manual, art=dict(hall=dict(text=parts['art']['text'], place_id='')),
                    sound=dict(turn=parts['sound']['sound']))
    assert approved['art']['hall']['text'] == '本场暖光'
    stale = dict(approved, camera=dict(hall=dict(text=parts['camera']['text'], video_ratio='')))
    assert case.write(2, direction=stale, direction_task_id=task['task_id']).status_code == 409
    data(case.write(2, direction=approved, direction_task_id=task['task_id']))
    assert case.read()['direction'] == approved


@pytest.mark.parametrize('repeat_tool', [True, False])
def test_coordination_stops(case, repeat_tool):
    move = dict(participant='visitor', start='门后', path='转身', end='门后')
    blocking = dict(trigger='铃响', continuity='不越门槛', moves=[move], outcome='none')
    data(case.write(0, direction=dict(statement='隐去身份', blocking=dict(turn=blocking))))
    original = case.read()['direction']

    def blocked(request):
        return json.dumps(proposal(scope(request), '门框遮挡', 'blocked', attempts='升高仍遮挡', excluded=['raise']))

    def repeat(request):
        part = scope(request)
        review = dict(method='raise', item='turn', evidence=part['blocking']['turn']['continuity'], requires=[],
                      staging='仍在门后', director='保留原位', impact='仍遮挡', alternative='横移', recommendation='升高')
        return json.dumps(dict(review=review, camera=json.loads(blocked(request))))

    first, _ = case.run(CAMERA, blocked)
    assert first['result']['status'] == 'blocked'
    request = dict(CAMERA, coordinate_from=first['task_id'], request_id=str(uuid4()))
    task, feedback = case.run(request, lookup if repeat_tool else repeat, 'tool_calls' if repeat_tool else 'stop')
    assert feedback['excluded'] == ['raise'] and feedback['problem'] == first['result']['text']
    assert task['result']['status'] == 'blocked'
    assert ('上限' if repeat_tool else '已排除') in task['result']['text']
    assert data(case.submit(request))['task_id'] == task['task_id']
    assert case.submit(dict(request, request_id=str(uuid4()))).status_code == 409
    assert case.read()['direction'] == original
    decision = dict(original, decisions=dict(hall='允许侧移'))
    data(case.write(1, direction=decision))
    assert case.submit(dict(request, request_id=str(uuid4()))).status_code == 409

    def shift(request):
        part = scope(request)
        return json.dumps(proposal(part, part['decisions']['hall'] + '拍背影',
                                   coordination=dict(gaze='门外', movement='侧移', axis='同侧', visibility='避开门框')))

    renewed, feedback = case.run(CAMERA, shift)
    assert feedback['decisions']['hall'] == '允许侧移'
    choice = dict(decision, camera=dict(hall=dict(text=renewed['result']['text'], video_ratio='')))
    data(case.write(2, direction=choice, direction_task_id=renewed['task_id']))
    assert case.read()['direction'] == choice


def test_reference_and_suggestion(case):
    def upload(colour):
        image = BytesIO()
        Image.new('RGB', (2, 2), colour).save(image, format='PNG')
        return data(case.client.post('/api/v1/studio/files/upload', data=dict(project_id='project'),
                                     files={'file': ('front.png', image.getvalue(), 'image/png')}))['id']

    first = upload('black')
    direction = dict(statement='只见剪影', decisions={})
    data(case.write(0, direction=direction))
    person, = [row for row in case.read()['production_objects'] if row['name'] == '林渡']
    design = dict(scene_id='hall', object_id=person['id'], purposes=['subject'], members=[], relations=[],
                  reference_file_id=first, reference_note='正面照仅参考体态')
    data(case.write(1, object_design=design))
    other = upload('white')
    assert first != other
    before = case.read()
    assert before['object_designs'][0]['reference_file_id'] == first
    selection = dict(CAMERA, reveal_check=True)

    def check(request):
        part = scope(request)
        conflict = part['suggestion']
        note = part['camera']['designs'][0]['reference_note']
        review = dict(reference=note, hint='背影', risk='玻璃反光', conflict=conflict or '无',
                      impact='提前揭示，改拍背影' if conflict else '未知', requires=['manual'] if conflict else [])
        return json.dumps(dict(camera=proposal(part, conflict or part['statement']), reveal=review))

    request = dict(selection, suggestion='正面露脸', request_id=str(uuid4()))
    blocked, feedback = case.run(request, check)
    assert feedback['scenes'][0]['requirements'] == '不可露脸' and feedback['statement'] == '只见剪影'
    assert blocked['result']['status'] == 'blocked' and blocked['result']['reveal']['conflict'] == '正面露脸'
    assert data(case.submit(request))['task_id'] == blocked['task_id']
    assert case.submit(dict(request, suggestion='')).status_code == 409
    conflict = dict(direction, camera=dict(hall=dict(text='正面露脸', video_ratio='')))
    assert case.write(2, direction=conflict, direction_task_id=blocked['task_id']).status_code == 409
    assert case.read() == before
    allowed, feedback = case.run(selection, check)
    assert not feedback['suggestion'] and allowed['result']['status'] == 'candidate'
    assert allowed['result']['reveal']['reference'] == '正面照仅参考体态'
    choice = dict(direction, camera=dict(hall=dict(text=allowed['result']['text'], video_ratio='')))
    assert case.write(2, object_design=dict(design, reference_file_id='missing')).status_code == 409
    assert case.read() == before
    replacement = dict(design, reference_file_id=other, reference_note='只参考袖口')
    data(case.write(2, object_design=replacement))
    assert case.write(3, direction=choice, direction_task_id=allowed['task_id']).status_code == 409
    new, feedback = case.run(selection, check)
    assert new['result']['reveal']['reference'] == '只参考袖口'
    assert '体态' not in str(feedback) and new['result']['text'] == '只见剪影'
    data(case.write(3, direction=choice, direction_task_id=new['task_id']))
    saved = case.read()
    assert saved['direction'] == choice and saved['object_designs'][0]['reference_file_id'] == other
    for row in case.receipts[-6:]:
        assert all(key not in str(row['request']) for key in (first, other, 'front.png', 'image_url'))


def test_capability(case):
    data(case.write(0, direction=dict(statement='保留铃声'),
                    requirements=dict(sound_requirements='目标不支持音轨，铃声需另定实现')))
    before = case.read()
    model = data(case.client.get(MODEL))
    selection = dict(target='turn', sound=True)
    try:
        data(case.client.patch(MODEL, json=dict(capability_profile=dict(tool_results=False))))
        failure = case.submit(selection)
        assert failure.status_code == 400 and '工具' in failure.text
        assert case.read() == before
    finally:
        data(case.client.patch(MODEL, json=dict(capability_profile=model['capability_profile'])))

    def missing(request):
        part = scope(request)
        return json.dumps(proposal(part, part['requirements']['sound_requirements'] + '，请确认后期补录', 'blocked'))

    task, feedback = case.run(selection, missing)
    assert task['result']['status'] == 'blocked' and '后期补录' in task['result']['text']
    assert feedback['scenes'][0]['items'][0]['id'] == 'turn'
    assert case.read() == before
    manual = dict(before['direction'], sound=dict(turn=dict(layers='保留铃声', implementation='后期补录')))
    data(case.write(1, direction=manual))
    assert case.read()['direction']['sound']['turn']['implementation'] == '后期补录'
    assert case.submit(selection).status_code == 409
