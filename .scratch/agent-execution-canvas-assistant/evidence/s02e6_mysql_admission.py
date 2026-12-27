"""M-01。双窗在同一空画布首次发送，MySQL 证实两条连接同时等待。"""
from collections import deque
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event

import httpx
import pymysql
import pytest

from tests.agent_validation import lab_mysql_isolation
from tests.agent_validation.controlled import provider
from tests.agent_validation.lab_background import _history
from tests.agent_validation.lab_mysql_admission import _wait
from tests.agent_validation.lab_mysql_answers import _blocked, _png, _tool, _windows
from tests.agent_validation.lab_reply import _events
from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url
from tests.simplification_baseline import workload

BASE = '/api/v1/studio'


def race(client, other, db, url, commands, endpoint='/turns', *, existing_session=False):
    """由第三条连接只占锁，依次确认两个等待线程再释放。"""
    with ThreadPoolExecutor(2) as pool, db.cursor() as cursor:
        lock = ('SELECT id FROM generation_canvases WHERE id=%s FOR UPDATE' if endpoint == '/turns' and not existing_session
                else 'SELECT canvas_id FROM canvas_assistant_sessions WHERE canvas_id=%s FOR UPDATE')
        cursor.execute(lock, url.split('/')[-1])
        assert cursor.fetchone()
        try:
            first = pool.submit(client.post, url + endpoint, json=commands[0], timeout=20)
            _blocked(cursor, 1)
            second = pool.submit(other.post, url + endpoint, json=commands[1], timeout=20)
            _blocked(cursor, 2)
            assert not first.done() and not second.done()
        finally:
            db.rollback()
        return first.result(), second.result()


def check_waiting(windows, db, url, commands, cases, receipts, member, receipt):
    """待答时两份同意图队列请求只留一份。回答竞争后只接续一次。"""
    client, other = windows
    _wait(lambda: _history(client, url)['pending_question'])
    pending = _history(client, url)['pending_question']
    assert other.post(url + '/turns', json=commands[1]).status_code == 409
    alias = dict(commands[1], request_id='alias')
    queued, denied = race(*windows, db, url, [commands[1], alias], '/queue')
    assert queued.status_code == 200 and denied.status_code == 409, (queued.text, denied.text)
    assert queued.json()['data']['turn_id'] is None
    state = _history(other, url)
    assert state['pending_question'] == pending and len(receipts) == 1
    assert [item['request_id'] for item in state['queue']] == [commands[1]['request_id']]
    answer = dict(question_id=pending['id'], answer='紧张逼近')
    endpoint = '/turns/' + receipt['turn_id'] + '/answer'
    member.write_text('manager')
    assert other.post(url + endpoint, json=answer).status_code == 403
    member.write_text('alice')
    cases.extend([('初稿回复', 'stop'), ('新稿回复', 'stop')])
    replies = race(*windows, db, url, [answer, answer], endpoint)
    assert [r.status_code for r in replies] == [202, 202]
    assert replies[0].json()['data'] == replies[1].json()['data']
    _wait(lambda: len(_history(client, url)['turns']) == 2)
    state = _history(other, url)
    assert not state['queue'] and not state['pending_question']
    assert [t['text'] for t in state['turns']] == [c['text'] for c in commands]
    assert [t['reply'] for t in state['turns']] == ['初稿回复', '新稿回复']
    assert len(receipts) == 3 and '紧张逼近' in str(receipts[1]['request'])
    assert commands[1]['text'] in str(receipts[2]['request'])
    assert [t['request_id'] for t in state['turns']] == [c['request_id'] for c in commands]
    events = [e['type'] for e in _events(client, url)]
    assert events.count('question.asked') == events.count('queue.admitted') == 1
    assert events.count('turn.completed') == 2


def check(client, other, db, cases, receipts, mode, reverse, files, member):
    canvas = client.post(BASE + '/generation-canvases', json={'name': 's02e6-71'}).raise_for_status().json()['data']
    url = BASE + '/chat/sessions/canvas/' + canvas['id']
    left = dict(request_id='original', text='分析画布氛围甲稿')
    right = left.copy()
    if mode == 'alias':
        right.update(request_id='alias')
    if mode == 'text':
        right.update(text='分析画布氛围乙稿')
    if mode == 'files':
        left.update(attachment_file_ids=files[:1])
        right.update(attachment_file_ids=files[1:])
    if mode == 'version':
        right.update(request_id='another', text='另做一版画布氛围乙稿')
    commands = [right, left] if reverse else [left, right]
    release = Event()

    def hold(_):
        assert release.wait(20)
        return question if mode == 'version' else '初稿回复'

    question, reason = _tool('ask_canvas_question', question='氛围如何？', options=['紧张逼近', '保持疏离'])
    cases.append((hold, reason if mode == 'version' else 'stop'))
    try:
        windows = (other, client) if reverse else (client, other)
        responses = race(*windows, db, url, commands)
        assert [r.status_code for r in responses] == [202, 202 if mode == 'same' else 409], [r.text for r in responses]
        receipt = responses[0].json()['data']
        if mode == 'same':
            assert responses[1].json()['data'] == receipt
        _wait(lambda: len(receipts) == 1)
        assert receipt == dict(session_id=canvas['id'], turn_id=commands[0]['request_id'], cursor=0)
        assert commands[0]['text'] in str(receipts[0]['request'])
        if mode == 'alias':
            assert other.post(url + '/queue', json=commands[1]).status_code == 409
        assert client.post(url + '/turns', json=commands[0]).json()['data'] == receipt
        assert _history(client, url)['pending_request']['request_id'] == commands[0]['request_id']
        member.write_text('manager')
        denied = other.post(url + '/turns', json=commands[0])
        assert denied.status_code == 403, denied.text
        member.write_text('alice')
    finally:
        release.set()
    if mode == 'version':
        check_waiting(windows, db, url, commands, cases, receipts, member, receipt)
        print(mode, reverse, receipt, flush=True)
        return
    _wait(lambda: len(_history(client, url)['turns']) == 1)
    for window in windows:
        assert window.post(url + '/turns', json=commands[0]).json()['data'] == receipt
        turn, = _history(window, url)['turns']
        assert turn['text'] == commands[0]['text'] and turn['reply'] == '初稿回复'
    if mode in ('text', 'files'):
        assert other.post(url + '/turns', json=commands[1]).status_code == 409
    assert len(receipts) == 1
    assert [e['type'] for e in _events(client, url)].count('turn.accepted') == 1
    if mode == 'files':
        selected, = commands[0]['attachment_file_ids']
        rejected, = commands[1]['attachment_file_ids']
        assert [a['file_id'] for a in turn['attachments']] == [selected]
        messages = str(receipts[0]['request']['messages'])
        assert selected in messages and 'image_url' in messages and rejected not in messages
    print(mode, reverse, receipt, flush=True)


@pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL 8')
def test_canvas_admission():
    cases = deque()
    with workload(iter(cases.popleft, None), mysql=True, provider_handler=provider) as (_, _, receipts, _):
        target = isolated_mysql_url(os.environ[TARGET_ENV])
        with pymysql.connect(**target.translate_connect_args(username='user')) as db, db.cursor() as cursor:
            cursor.execute('UPDATE models SET capability_profile=%s', (json.dumps({
                'native_streaming': {'declaration': 'unsupported'},
                'tool_calling': {'declaration': 'supported'},
                'image_inputs': {'declaration': 'supported'},
            }),))
            db.commit()
            module = lab_mysql_isolation.__name__
            with TemporaryDirectory() as root, _windows(Path(root), application=module, worker_module=module) as client:
                member = Path(root) / 'member'
                member.write_text('alice')
                files = []
                for color in ('red', 'blue'):
                    image = {'file': (color + '.png', _png(color), 'image/png')}
                    uploaded = client.post(BASE + '/files/upload', files=image).raise_for_status()
                    files.append(uploaded.json()['data']['id'])
                with httpx.Client(base_url=client.base_url, trust_env=False) as other:
                    for mode in ('same', 'text', 'files', 'alias', 'version'):
                        for reverse in (False, True):
                            receipts.clear()
                            check(client, other, db, cases, receipts, mode, reverse, files, member)
