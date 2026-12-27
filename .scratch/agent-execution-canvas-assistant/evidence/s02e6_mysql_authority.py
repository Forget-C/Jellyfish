"""M-06。原 API 和实际执行者，身份目录、模型响应和画布行锁分别控制先后。"""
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
from tests.agent_validation.lab_mysql_answers import _blocked, _tool, _windows
from tests.agent_validation.lab_reply import _events
from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url
from tests.simplification_baseline import workload


BASE = '/api/v1/studio'


def revoke_waiter(client, db, cases, receipts, root):
    """在独立连接上交接会话行锁，越过检查点写入，等待预占的锁定读。"""
    canvas = client.post(BASE + '/generation-canvases', json={'name': 's02e6-wait'}).raise_for_status().json()['data']
    url = BASE + '/chat/sessions/canvas/' + canvas['id']
    flag = root / 'alice.revoked'
    cases.append(('失权后不得发送', 'stop'))
    with db.cursor() as cursor:
        cursor.execute("""CREATE TRIGGER queue_waiter BEFORE UPDATE ON canvas_assistant_sessions
            FOR EACH ROW BEGIN
            IF OLD.pending_checkpoint IS NULL AND NEW.pending_checkpoint IS NOT NULL THEN
                DO SLEEP(0.4);
            END IF;
            END""")
        response = client.post(url + '/turns', json=dict(request_id='wait', text='简单描述天气'))
        assert response.status_code == 202

        def locked():
            db.rollback()
            cursor.execute('SELECT pending_checkpoint IS NOT NULL FROM canvas_assistant_sessions WHERE canvas_id=%s FOR UPDATE',
                           canvas['id'])
            return cursor.fetchone()[0]
        try:
            _wait(locked)
            for _ in range(10):
                _wait(lambda: cursor.execute("""SELECT processlist_info FROM performance_schema.threads
                    WHERE thread_id IN (SELECT requesting_thread_id FROM performance_schema.data_lock_waits)
                    AND processlist_info LIKE '%canvas_assistant_sessions%'"""))
                queries = [q[0][:25] for q in cursor.fetchall()]
                print('阻塞语句', queries, flush=True)
                if any(q.startswith('SELECT') for q in queries):
                    flag.touch()
                    break
                assert locked()
            assert flag.exists()
        finally:
            db.rollback()
        cursor.execute('DROP TRIGGER queue_waiter')

        def ended():
            db.rollback()
            return cursor.execute("SELECT 1 FROM canvas_assistant_sessions WHERE canvas_id=%s AND pending_token IS NULL",
                                  canvas['id'])
        _wait(ended)
        flag.unlink()
        db.rollback()
        print('撤权时已有锁等待，实收', len(receipts), flush=True)
        assert not receipts
        cases.clear()


def turn(client, other, cases, receipts, root, mode):
    canvas = client.post(BASE + '/generation-canvases', json={'name': 's02e6-76'}).raise_for_status().json()['data']
    url = BASE + '/chat/sessions/canvas/' + canvas['id']
    path = BASE + '/generation-canvases/' + canvas['id']
    card = dict(id='target', type='model.video', prompt=dict(segments=[dict(id='first', kind='text', text='快速推近')]))
    draft = dict(canvas['document'], cards=[card])
    save = dict(request_id='initial', expected_revision=0, document=draft)
    revision = client.put(path, json=save).raise_for_status().json()['data']['revision']
    context = dict(revision=revision, draft=draft, scope='selection', card_ids=['target'])
    entered, release = Event(), Event()
    calls, reason = _tool('read_canvas')
    flag = root / ('alice.offline' if mode == 'offline' else 'alice.revoked')

    def hold(_):
        entered.set()
        assert release.wait(15)
        return '迟到正文', calls

    if mode == 'tool_first':
        cases.append((calls, reason))
    class Chunks(list):
        def __iter__(self):
            yield {'content': '已交付'}, None
            entered.set()
            assert release.wait(15)
            yield {'content': '迟到正文'}, 'stop'

    if mode == 'stop_stream':
        cases.append((Chunks(), 'chunks'))
    elif mode != 'stop_first':
        cases.append((hold, reason))
    body = dict(request_id='main', text='把这张卡的推近放慢', context=context)
    if mode == 'stop_stream':
        body['stream_reply'] = True
    if mode == 'stop_first':
        member = root / 'member'
        member.write_text('bob')
        hidden = other.post(BASE + '/generation-canvases', json={'name': '不可见晨雾'}).raise_for_status().json()['data']
        other.put(BASE + '/generation-canvases/' + hidden['id'], json=dict(save, document=dict(hidden['document'], cards=[card]))).raise_for_status()
        member.write_text('alice')
        denied = client.post(url + '/turns', json=dict(body, request_id='hidden',
            canvas_references=[dict(canvas_id=hidden['id'], card_ids=['target'])]))
        assert denied.status_code == 404 and '不可见晨雾' not in denied.text and not receipts
    assert client.post(url + '/turns', json=body).status_code == 202
    try:
        if mode != 'stop_first':
            assert entered.wait(10)
        if mode.startswith('stop'):
            if mode == 'stop_stream':
                _wait(lambda: any(event['type'] == 'message.updated' for event in _events(other, url)))
            other.post(url + '/turns/main/stop/snapshot').raise_for_status()
        else:
            flag.touch()
            assert other.get(url + '/snapshot').status_code == (503 if mode == 'offline' else 403)
    finally:
        release.set()
    if flag.exists():
        # 保持撤权直至原执行者退出，独立连接只观察事务完成。
        with pymysql.connect(**isolated_mysql_url(os.environ[TARGET_ENV]).translate_connect_args(username='user'),
                             autocommit=True) as db, db.cursor() as cursor:
            _wait(lambda: cursor.execute('SELECT 1 FROM canvas_assistant_sessions WHERE canvas_id=%s AND pending_token IS NULL',
                                         (canvas['id'],)))
        flag.unlink()
    events = [e['type'] for e in _events(other, url)]
    state = _history(client, url)
    print(mode, events, len(receipts), [t.get('operation') for t in state['turns']], flush=True)
    assert '迟到正文' not in str(state)
    assert events.count('tool.started') == int(mode == 'tool_first')
    assert len(receipts) == (0 if mode == 'stop_first' else 2 if mode == 'tool_first' else 1)
    if mode.startswith('stop'):
        stopped, = state['turns']
        assert stopped['stopped']
        if mode == 'stop_stream':
            assert stopped['reply'] == '已交付'
            assert stopped['operation']['settled_requests'] == 1
        if mode == 'stop_after':
            assert stopped['operation']['reserved_requests'] + stopped['operation']['settled_requests'] == 1
    else:
        assert events[-1] == 'turn.interrupted'
        assert events.count('tool.completed') == int(mode == 'tool_first')


def review(client, other, db, cases, receipts, root, revoke_first):
    canvas = client.post(BASE + '/generation-canvases', json={'name': 's02e6-76'}).raise_for_status().json()['data']
    path = BASE + '/generation-canvases/' + canvas['id']
    url = BASE + '/chat/sessions/canvas/' + canvas['id']
    card = dict(id='target', type='model.video', prompt=dict(segments=[dict(id='first', kind='text', text='快速推近')]))
    draft = dict(canvas['document'], cards=[card])
    save = dict(request_id='initial', expected_revision=0, document=draft)
    revision = client.put(path, json=save).raise_for_status().json()['data']['revision']
    context = dict(revision=revision, draft=draft, scope='selection', card_ids=['target'])
    edit = dict(card_id='target', target=dict(kind='video_prompt_segment', segment_id='first'), text='缓慢推近')
    group = dict(title='字段', changes=[dict(kind='edit_field', change=edit)])
    cases.extend([_tool('read_canvas'), _tool('preview_canvas_changes', groups=[group]), ('准备了修改建议', 'stop')])
    command = dict(request_id='explicit', text='把这张卡的推近放慢', context=context)
    client.post(url + '/turns', json=command).raise_for_status()
    _wait(lambda: _history(client, url)['turns'])
    turn, = _history(other, url)['turns']
    assert turn['proposal']['state'] == 'pending'
    endpoint = url + '/proposals/explicit'
    command = dict(action='approve', approval_mode='manual', expected_revision=revision)
    member = root / 'member'
    for user in ('bob', 'manager'):
        member.write_text(user)
        denied = other.post(endpoint, json=command)
        assert denied.status_code in (403, 404) and '推近' not in denied.text
        hidden = other.get(url + '/snapshot')
        if user == 'bob':
            assert hidden.status_code == 404 and '推近' not in hidden.text
        else:
            assert hidden.status_code == 200
    member.write_text('alice')
    revoked = root / ('alice.offline' if revoke_first == 'offline' else 'alice.revoked')
    status = 503 if revoke_first == 'offline' else 403
    with ThreadPoolExecutor(1) as pool, db.cursor() as cursor:
        if revoke_first == 'signed':
            cursor.execute('SELECT request_id FROM canvas_edit_approval_snapshots WHERE canvas_id=%s FOR UPDATE', canvas['id'])
            approval, = cursor.fetchone()
        else:
            cursor.execute('SELECT id FROM generation_canvases WHERE id=%s FOR UPDATE', canvas['id'])
        response = pool.submit(client.post, endpoint, json=command, timeout=20)
        try:
            _blocked(cursor, 1)
            if revoke_first == 'signed':
                cursor.execute('SELECT action FROM approval_decisions WHERE request_id=%s FOR SHARE', approval)
                assert cursor.fetchone() == ('approve',)
            if revoke_first:
                revoked.touch()
        finally:
            db.rollback()
        if not revoke_first:
            def committed():
                cursor.execute('SELECT revision FROM generation_canvases WHERE id=%s', canvas['id'])
                value = cursor.fetchone()[0]
                db.rollback()
                return value == revision + 1
            _wait(committed)
            revoked.touch()
        result = response.result()
        assert other.get(path).status_code == status
        revoked.unlink()
    current = other.get(path).raise_for_status().json()['data']
    turn, = _history(other, url)['turns']
    print('revoke first', revoke_first, result.status_code, turn['proposal']['state'], current['revision'], flush=True)
    if revoke_first:
        assert result.status_code == status and '推近' not in result.text
        assert turn['proposal']['state'] == 'pending'
    else:
        assert result.status_code == 200 and turn['proposal']['state'] == 'applied'
    assert current['revision'] == revision + int(not revoke_first)
    assert current['document']['cards'][0]['prompt']['segments'][0]['text'] == ('快速推近' if revoke_first else '缓慢推近')
    assert len(receipts) == 3


@pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL 8')
def test_canvas_authority():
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
                with httpx.Client(base_url=client.base_url, trust_env=False) as other:
                    revoke_waiter(client, db, cases, receipts, Path(root))
                    cursor.execute("UPDATE models SET capability_profile=JSON_SET(capability_profile, '$.native_streaming.declaration', 'supported')")
                    db.commit()
                    turn(client, other, cases, receipts, Path(root), 'stop_stream')
                    cursor.execute("UPDATE models SET capability_profile=JSON_SET(capability_profile, '$.native_streaming.declaration', 'unsupported')")
                    db.commit()
                    for mode in ('stop_first', 'stop_after', 'revoke', 'offline', 'tool_first'):
                        receipts.clear()
                        turn(client, other, cases, receipts, Path(root), mode)
                    for first in ('signed', 'revoked', 'offline', None):
                        receipts.clear()
                        review(client, other, db, cases, receipts, Path(root), first)
