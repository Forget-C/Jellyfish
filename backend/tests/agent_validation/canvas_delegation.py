"""A-03。用回环端实收验证同轮委派、依赖和综合。"""
from collections import deque
from functools import partial
import json
from threading import Barrier, Event
from time import monotonic, sleep

import pytest

from tests.agent_validation.controlled import provider
from tests.agent_validation.lab_mysql_admission import _wait
from tests.agent_validation.lab_mysql_answers import _png, _tool
from tests.simplification_baseline import workload
from .receipt_audit import audited_workload


BASE = '/api/v1/studio'
DELEGATE = 'delegate_canvas_tasks'


@pytest.fixture
def session(request):
    cases = deque([_tool('read_canvas')])
    handler = partial(provider, usage=dict(prompt_tokens=100, completion_tokens=10, total_tokens=110))
    run = getattr(request, "param", workload)
    with run(iter(cases.popleft, None), provider_handler=handler, isolated_images=True) as (api, _, receipts, _):
        api.patch('/api/v1/llm/models/model', json={'capability_profile': {
            'image_inputs': {'declaration': 'supported'}, 'tool_calling': {'declaration': 'supported'},
        }}).raise_for_status()
        files = []
        for color in ('red', 'blue'):
            image = api.post(BASE + '/files/upload', files={'file': (color + '.png', _png(color), 'image/png')})
            files.append(image.raise_for_status().json()['data']['id'])
        canvas = api.post(BASE + '/generation-canvases', json={'name': 'A-03'}).raise_for_status().json()['data']
        url = BASE + '/chat/sessions/canvas/' + canvas['id']

        def history():
            # 进展密集提交时，服务端会拒绝游标跨版本的快照。仅重读该类响应。
            deadline = monotonic() + 3
            while True:
                response = api.get(url + '/snapshot')
                if response.status_code != 503 or monotonic() >= deadline:
                    return response.raise_for_status().json()['data']['history']
                error = response.json()
                assert error['message'] == 'Canvas conversation changed while reading its snapshot'
                assert error['data'] is None
                print('snapshot changed', canvas['id'])
                sleep(.02)

        yield api, cases, receipts, files, canvas, url, history
        assert not cases


@pytest.mark.parametrize("session", [audited_workload], indirect=True)
def test_review_before_design(session):
    _, cases, receipts, files, _, _, history = session
    tasks = [
        dict(id='review', role='footage-continuity-review', task='审看蓝色画面', attachment_file_ids=files[1:]),
        dict(id='design', role='storyboard-design', task='设计过渡', depends_on=['review']),
    ]

    def during_design(_):
        prior, = history()['pending_progress']['subtasks']
        assert prior['id'] == 'review' and prior['result'] == '蓝色占满画面'
        return '建议淡入'

    cases.extend([_tool(DELEGATE, tasks=tasks), ('蓝色占满画面', 'stop'), (during_design, 'stop'),
                  ('蓝色画面建议淡入', 'stop')])
    turn = _turn(session)
    main, dispatch, review, design, synthesis = [item['request'] for item in receipts]
    assert dispatch['messages'][-1]['tool_call_id'] == 'read_canvas'
    assert synthesis['messages'][-1]['tool_call_id'] == DELEGATE
    red, blue = _images(main)
    assert red != blue and _images(review) == [blue] and files[0] not in str(review)
    assert not review.get('tools') and not design.get('tools')
    assert 'image_url' not in str(design) and all(file not in str(design) for file in files)
    assert json.loads(design['messages'][-1]['content'])['前置结果'] == ['蓝色占满画面']
    assert '建议淡入' in str(synthesis)
    reviewed, designed = turn['subtasks']
    assert [item['file_id'] for item in reviewed['evidence']] == files[1:]
    assert designed['result'] == '建议淡入'
    assert turn['reply'] == '蓝色画面建议淡入'


def _images(request):
    return [item['image_url'] for item in request['messages'][-1]['content'] if item['type'] == 'image_url']


def _turn(session, before_poll=None):
    api, _, receipts, files, canvas, url, history = session
    body = dict(request_id='dispatch', text='审看第二张图，再设计过渡，另给独立建议', attachment_file_ids=files,
                review_attachment_file_ids=files[1:], context=dict(
                    draft=canvas['document'], revision=canvas['revision'], scope='canvas'))

    assert api.post(url + '/turns', json=body).status_code == 202
    if before_poll is not None:
        assert before_poll.wait(12)
    _wait(lambda: history()['turns'])
    turn, = history()['turns']
    print(turn['operation'], [(t['id'], t['status']) for t in turn['subtasks']])
    assert turn['operation']['settled_requests'] == len(receipts)
    assert turn['operation']['reserved_requests'] == 0
    assert turn['generation'] is None and turn['approval_audit'] is None
    assert turn['proposal'] is None
    assert [tool['name'] for tool in turn['tool_calls'][:2]] == ['read_canvas', DELEGATE]
    assert all(item['http'] == 200 for item in receipts)
    assert api.post(url + '/turns', json=body).status_code == 202
    assert history()['turns'] == [turn]
    saved = api.get(BASE + '/generation-canvases/' + canvas['id']).raise_for_status().json()['data']
    assert saved['document'] == canvas['document'] and saved['revision'] == canvas['revision']
    return turn


@pytest.mark.parametrize('simultaneous_reads', [False, True])
@pytest.mark.parametrize('first', ['节奏', '结尾'])
def test_parallel_advice_survives_missing_review(session, first, simultaneous_reads):
    _, cases, receipts, _, _, _, history = session
    tasks = [
        dict(id='beat', role='storyboard-design', task='节奏'),
        dict(id='review', role='footage-continuity-review', task='审看'),
        dict(id='end', role='storyboard-design', task='结尾'),
        dict(id='design', role='storyboard-design', task='设计过渡', depends_on=['review']),
    ]
    started = Barrier(2, timeout=6)
    ready = Event()
    finished = []

    def answer(request):
        payload = json.loads(request['messages'][-1]['content'])
        assert payload['前置结果'] == [] and not request.get('tools')
        name = payload['任务']
        started.wait()
        if name != first:
            _wait(lambda: any(t['task'] == first for t in history()['pending_progress']['subtasks']))
        finished.append(name)
        if name != first:
            ready.set()
        return '建议' + name

    cases.extend([_tool(DELEGATE, tasks=tasks), (answer, 'stop'), (answer, 'stop'),
                  ('审看未完成，保留节奏和结尾建议', 'stop')])
    turn = _turn(session, None if simultaneous_reads else ready)
    assert len(receipts) == 5 and finished[0] == first
    by_id = {task['id']: task for task in turn['subtasks']}
    assert by_id['beat']['result'] == '建议节奏' and by_id['end']['result'] == '建议结尾'
    assert by_id['review']['status'] == 'failed' and by_id['design']['status'] == 'blocked'
    synthesis = receipts[-1]['request']['messages'][-1]['content']
    assert all(word in synthesis for word in ('建议节奏', '建议结尾', 'blocked', 'failed'))


def test_four_across_batches_and_recursive_attempt(session):
    _, cases, receipts, *_ = session

    def task(name, *depends):
        return dict(id=name, role='storyboard-design', task='设计' + name, depends_on=list(depends))

    def delegate(key, *tasks):
        calls, reason = _tool(DELEGATE, tasks=tasks)
        calls[0]['id'] = key
        return calls, reason

    cases.extend([
        delegate('one', task('a')), ('建议甲', 'stop'),
        delegate('two', task('b', 'a'), task('c', 'b'), task('d', 'c')),
        ('建议乙', 'stop'), ('建议丙', 'stop'), delegate('nested', task('recursive')),
        delegate('three', dict(task('renamed'), task='设计a')), ('保留前三项建议，第四项失败', 'stop'),
    ])
    turn = _turn(session)
    assert len(receipts) == 9
    children = [item['request'] for item in receipts if not item['request'].get('tools')]
    inputs = [json.loads(child['messages'][-1]['content']) for child in children]
    assert [item['任务'] for item in inputs] == ['设计a', '设计b', '设计c', '设计d']
    assert [item['前置结果'] for item in inputs] == [[], ['建议甲'], ['建议乙'], ['建议丙']]
    assert 'at most four' in str(receipts[-1]['request']['messages'][-1])
    assert [(item['id'], item['status']) for item in turn['subtasks']] == [
        ('a', 'completed'), ('b', 'completed'), ('c', 'completed'), ('d', 'failed'),
    ]


def test_no_recursive_dispatch_even_with_unused_slots(session):
    _, cases, receipts, *_ = session
    tasks = [dict(id='outer', role='storyboard-design', task='设计首镜')]
    nested = [dict(id='nested', role='storyboard-design', task='另请设计末镜')]
    cases.extend([_tool(DELEGATE, tasks=tasks), _tool(DELEGATE, tasks=nested), ('首镜设计失败', 'stop')])
    turn = _turn(session)
    _, _, specialist, synthesis = [item['request'] for item in receipts]
    assert not specialist.get('tools')
    assert 'failed' in synthesis['messages'][-1]['content']
    outer, = turn['subtasks']
    assert outer['id'] == 'outer' and outer['status'] == 'failed'
