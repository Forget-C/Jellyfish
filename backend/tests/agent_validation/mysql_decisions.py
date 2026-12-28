"""M-04. 按实收复核请求及 MySQL 锁等待排列人工决定。"""
from collections import deque
from concurrent.futures import ThreadPoolExecutor
import json
import os
from threading import Event

import pymysql

from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url
from tests.simplification_baseline import workload
from .controlled import provider
from .lab_background import _history
from .lab_mysql_admission import _wait
from .lab_mysql_answers import _blocked, _tool


def ordered_posts(client, lock, path, bodies):
    """放开行锁前确认两个 HTTP 请求均已到达不同的 MySQL 线程。"""
    target = isolated_mysql_url(os.environ[TARGET_ENV])
    with ThreadPoolExecutor(2) as pool:
        with pymysql.connect(**target.translate_connect_args(username='user')) as db, db.cursor() as cursor:
            cursor.execute(*lock)
            pending = []
            for body in bodies:
                pending.append(pool.submit(client.post, path, json=body, timeout=20))
                _blocked(cursor, len(pending))
            db.rollback()
        return [item.result() for item in pending]


def test_review_and_reject():
    cases = deque()
    with workload(iter(cases.popleft, None), mysql=True, provider_handler=provider) as (client, _, receipts, _):
        client.patch('/api/v1/llm/models/model', json={'capability_profile': {
            'tool_calling': {'declaration': 'supported'},
        }}).raise_for_status()
        for mode in ('review', 'reject', 'edit', 'approve'):
            _review(client, cases, receipts, mode)


def _review(client, cases, receipts, mode):
    base = '/api/v1/studio/generation-canvases'
    canvas = client.post(base, json={'name': '复核'}).raise_for_status().json()['data']
    url = base + '/' + canvas['id']
    chat = '/api/v1/studio/chat/sessions/canvas/' + canvas['id']
    path = chat + '/proposals/check'
    document = dict(canvas['document'], cards=[{
        'id': 'target', 'type': 'model.video', 'prompt': {'segments': [
            {'kind': 'text', 'id': 'first', 'text': '快速推近'},
        ]},
    }])
    saved = client.put(url, json=dict(request_id='init', expected_revision=canvas['revision'], document=document))
    revision = saved.raise_for_status().json()['data']['revision']
    client.patch(url + '/assistant/approval', json={'approval_mode': 'automatic'}).raise_for_status()
    change = dict(card_id='target', target=dict(kind='video_prompt_segment', segment_id='first'), text='缓慢推近')
    group = dict(title='字段', changes=[dict(kind='edit_field', change=change)])
    cases.extend([_tool('read_canvas'), _tool('preview_canvas_changes', groups=[group]), ('已准备', 'stop')])
    context = dict(revision=revision, draft=document, scope='selection', card_ids=['target'])
    start = len(receipts)
    lock = ('SELECT canvas_id FROM canvas_assistant_sessions WHERE canvas_id=%s FOR UPDATE', canvas['id'])
    body = dict(request_id='check', text='把这张卡的推近放慢', context=context)
    other = body if mode == 'review' else dict(body, text='改成固定机位')
    first, second = ordered_posts(client, lock, chat + '/turns', [body, other])
    assert first.status_code == 202, first.text
    if mode == 'review':
        assert first.json() == second.json()
    else:
        assert second.status_code == 409, second.text
    _wait(lambda: _history(client, chat)['turns'])
    turn, = _history(client, chat)['turns']
    assert turn['proposal']['state'] == 'pending'
    auto = dict(action='approve', approval_mode='automatic', decision_id='automatic', expected_revision=revision)
    manual = dict(action='reject', approval_mode='manual', decision_id='manual', expected_revision=revision)
    entered, release = Event(), Event()

    def review(request):
        assert not request.get('tools') and json.loads(request['messages'][-1]['content'])['group_id'] == '1'
        entered.set()
        assert release.wait(15)
        return '{"decision":"approve","reason":"命中指定字段"}'

    assert not cases
    if mode == 'approve':
        cases.append((review, 'stop'))
        target = isolated_mysql_url(os.environ[TARGET_ENV])
        with ThreadPoolExecutor(2) as pool:
            approval = pool.submit(client.post, path, json=auto, timeout=20)
            try:
                assert entered.wait(10)
                # 复核实收后再锁画布，保证自动决定和拒绝按此顺序排队。
                with pymysql.connect(**target.translate_connect_args(username='user')) as db, db.cursor() as cursor:
                    cursor.execute('SELECT id FROM generation_canvases WHERE id=%s FOR UPDATE', (canvas['id'],))
                    release.set()
                    _blocked(cursor, 1)
                    rejection = pool.submit(client.post, path, json=manual, timeout=20)
                    _blocked(cursor, 2)
                    db.rollback()
            finally:
                release.set()
            approved = approval.result().raise_for_status().json()['data']
            assert rejection.result().status_code == 409
        before, = _history(client, chat)['turns']
        audit, = before['approval_audit']
        assert audit['outcome'] == 'applied'
        replay = client.post(path, json=auto).raise_for_status().json()['data']
        assert approved['automatic_review']['reason'] == '命中指定字段'
        assert replay == {**approved, 'automatic_review': {
            **approved['automatic_review'], 'reason': '已签发此组的原决定',
        }}
        current = client.get(url).raise_for_status().json()['data']
        assert current['revision'] == revision + 1
        assert current['document']['cards'][0]['prompt']['segments'][0]['text'] == '缓慢推近'
        turn, = _history(client, chat)['turns']
        assert turn['proposal']['state'] == 'applied'
        assert turn['approval_audit'] == [audit]
        assert len(receipts) - start == 4
        print(mode, canvas['id'], len(receipts) - start, flush=True)
        return
    if mode == 'reject':
        lock = ('SELECT id FROM generation_canvases WHERE id=%s FOR UPDATE', canvas['id'])
        rejected, result = ordered_posts(client, lock, path, [manual, auto])
        rejected.raise_for_status()
    else:
        cases.append((review, 'stop'))
        with ThreadPoolExecutor(1) as pool:
            future = pool.submit(client.post, path, json=auto, timeout=20)
            try:
                assert entered.wait(10)
                if mode == 'edit':
                    document['name'] = '用户改动'
                    client.put(url, json=dict(request_id='edit', expected_revision=revision,
                                              document=document)).raise_for_status()
                else:
                    client.post(path, json=manual).raise_for_status()
            finally:
                release.set()
            result = future.result()
    assert result.status_code == 409, result.text
    if mode != 'edit':
        assert client.post(path, json=dict(auto, decision_id='again')).status_code == 409
    current = client.get(url).raise_for_status().json()['data']
    assert current['revision'] == revision + int(mode == 'edit')
    assert current['document']['cards'][0]['prompt']['segments'][0]['text'] == '快速推近'
    turn, = _history(client, chat)['turns']
    assert turn['proposal']['state'] == ('pending' if mode == 'edit' else 'rejected')
    assert len(receipts) - start == (3 if mode == 'reject' else 4)
    print(mode, canvas['id'], len(receipts) - start, flush=True)
