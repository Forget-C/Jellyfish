"""M-09。逐组事务失败及响应丢失，独立窗口重读并重放原决定。"""
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
import json
import os
from pathlib import Path
from select import select
import socket
from socketserver import BaseRequestHandler, ThreadingTCPServer
from tempfile import TemporaryDirectory
from threading import Event, Thread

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


@contextmanager
def interrupt_commit(target, enabled):
    """仅为本地一次性库切断关联组事务的 COMMIT，其他事务原样转发。"""
    if not enabled:
        yield
        return
    assert target.host == '127.0.0.1'
    dropped = Event()

    class Forward(BaseRequestHandler):
        def handle(self):
            with socket.create_connection((target.host, target.port)) as mysql:
                armed = False
                while True:
                    for reader in select([self.request, mysql], [], [])[0]:
                        if reader is mysql:
                            data = mysql.recv(65536)
                            if not data:
                                return
                            self.request.sendall(data)
                            continue
                        header = reader.recv(4, socket.MSG_WAITALL)
                        if len(header) != 4:
                            return
                        size = int.from_bytes(header[:3], 'little')
                        packet = reader.recv(size, socket.MSG_WAITALL)
                        if len(packet) != size:
                            return
                        # MySQL COM_QUERY，限定本次测试生成的第二组执行回执。
                        if packet.startswith(b'\x03INSERT INTO canvas_edit_approval_executions '):
                            armed = b"'2'" in packet
                        if armed and packet.upper() == b'\x03COMMIT':
                            dropped.set()
                            return
                        if packet.upper() == b'\x03ROLLBACK':
                            armed = False
                        mysql.sendall(header + packet)

    with ThreadingTCPServer((target.host, 0), Forward) as server:
        thread = Thread(target=server.serve_forever)
        thread.start()
        original = os.environ[TARGET_ENV]
        try:
            os.environ[TARGET_ENV] = target.set(port=server.server_address[1]).render_as_string(hide_password=False)
            yield
            assert dropped.is_set()
        finally:
            os.environ[TARGET_ENV] = original
            server.shutdown()
            thread.join()


def prepare(client, cases):
    canvas = client.post(BASE + '/generation-canvases', json={'name': 's02e6-79'}).raise_for_status().json()['data']
    path = BASE + '/generation-canvases/' + canvas['id']
    url = BASE + '/chat/sessions/canvas/' + canvas['id']
    draft = dict(canvas['document'], cards=[dict(id='note', type='content.text', text='草案')])
    client.put(path, json=dict(request_id='initial', expected_revision=0, document=draft)).raise_for_status()
    edit = dict(card_id='note', target=dict(kind='card_text'), text='定稿')
    groups = [dict(title='独立', changes=[dict(kind='edit_field', change=edit)]),
              dict(title='关联', changes=[
                  dict(kind='add_card', reference='source', card=dict(kind='add_text_card', text='窗前')),
                  dict(kind='add_card', reference='shot', card=dict(kind='add_model_card', modality='video', prompt='近景')),
                  dict(kind='connect_cards', source_card='source', source_port='text', target_card='shot', target_port='text'),
              ])]
    cases.extend([_tool('read_canvas'), _tool('preview_canvas_changes', groups=groups), ('准备了修改建议', 'stop')])
    context = dict(revision=1, draft=draft, scope='canvas')
    command = dict(request_id='edit', text='将草案改为定稿，另建窗前文本卡连到新近景视频卡', context=context)
    assert client.post(url + '/turns', json=command).status_code == 202
    _wait(lambda: _history(client, url)['turns'])
    turn, = _history(client, url)['turns']
    assert [g['state'] for g in turn['proposal']['groups']] == ['pending', 'pending']
    return path, url


def check(client, path, url, complete):
    current = client.get(path).raise_for_status().json()['data']
    assert current['revision'] == 2 + complete
    document = current['document']
    cards = document['cards']
    assert cards[0]['id'] == 'note' and cards[0]['text'] == '定稿'
    turn, = _history(client, url)['turns']
    audit = {tuple(item['group_ids']): item for item in turn['approval_audit']}
    assert len(turn['approval_audit']) == 2
    assert audit['1',]['outcome'] == 'applied'
    assert audit['2',]['outcome'] == ('applied' if complete else 'approved')
    assert audit['1',]['decision_id'] == audit['2',]['decision_id']
    if complete:
        _, source, shot = cards
        assert source['text'] == '窗前' and shot['prompt']['segments'][0]['text'] == '近景'
        edge, = document['edges']
        assert (edge['source_card'], edge['target_card']) == (source['id'], shot['id'])
        assert document['input_order'][shot['id']]['text'] == [edge['id']]
    else:
        assert len(cards) == 1 and not document.get('edges')
    return current, audit['1',]


def overlap(first, second, db, path, endpoint, command, lost):
    with ThreadPoolExecutor(2) as pool, db.cursor() as cursor:
        db.begin()
        cursor.execute('SELECT id FROM generation_canvases WHERE id=%s FOR UPDATE', path.split('/')[-1])
        assert cursor.fetchone()
        try:
            request = first.build_request('POST', endpoint, json=command, timeout=20)
            a = pool.submit(first.send, request, stream=lost)
            _blocked(cursor, 1)
            b = pool.submit(second.post, endpoint, json=command, timeout=20)
            _blocked(cursor, 2)
            assert not a.done() and not b.done()
        finally:
            db.rollback()
        response = a.result()
        if lost:
            # 服务器已提交并发回响应头，窗口关闭，客户端拿不到业务回执。
            assert response.status_code == 200 and not response.is_stream_consumed
            response.close()
        return [None if lost else response.status_code, b.result().status_code]


@pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL 8')
def test_groups():
    cases = deque()
    with workload(iter(cases.popleft, None), mysql=True, provider_handler=provider) as (_, _, receipts, _), TemporaryDirectory() as root:
        target = isolated_mysql_url(os.environ[TARGET_ENV])
        module = lab_mysql_isolation.__name__
        (Path(root) / 'member').write_text('alice')

        def restart():
            return _windows(Path(root), application=module, worker_module=module)

        faults = {
            'commit': None,
            'write': ('BEFORE UPDATE ON generation_canvases', 'NEW.revision=3'),
            'receipt': ('BEFORE INSERT ON canvas_edit_approval_executions', "NEW.group_id='2'"),
            'lost': None,
        }
        command = dict(action='approve', expected_revision=1, decision_id='approve-two', group_ids=['1', '2'])
        with pymysql.connect(**target.translate_connect_args(username='user'), autocommit=True) as db, db.cursor() as cursor:
            cursor.execute('UPDATE models SET capability_profile=%s', (json.dumps({
                'native_streaming': {'declaration': 'unsupported'},
                'tool_calling': {'declaration': 'supported'},
            }),))
            for fault, trigger in faults.items():
                pending = []
                with (interrupt_commit(target, fault == 'commit'), restart() as client,
                      httpx.Client(base_url=client.base_url, trust_env=False) as other):
                    for first, second in ((client, other), (other, client)):
                        receipts.clear()
                        path, url = prepare(client, cases)
                        endpoint = url + '/proposals/edit'
                        if trigger and not pending:
                            cursor.execute(f"""CREATE TRIGGER pause_group {trigger[0]} FOR EACH ROW BEGIN
                                IF {trigger[1]} THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='s02e6-79'; END IF;
                                END""")
                        codes = overlap(first, second, db, path, endpoint, command, fault == 'lost')
                        print(fault, first is client, codes, len(receipts), flush=True)
                        assert codes == ([None, 200] if fault == 'lost' else [500, 500])
                        state = check(other, path, url, fault == 'lost')
                        assert len(receipts) == 3
                        pending.append((path, url, state))
                if trigger:
                    cursor.execute('DROP TRIGGER pause_group')
                with restart() as client:
                    for path, url, (before, independent) in pending:
                        _wait(lambda: client.get(path).json()['data']['revision'] == 3)
                        after, audit = check(client, path, url, True)
                        assert audit == independent
                        if fault == 'lost':
                            assert before == after
                        replay = client.post(url + '/proposals/edit', json=command).raise_for_status().json()['data']
                        assert replay['receipt'] and check(client, path, url, True) == (after, audit)
                        assert len(receipts) == 3
                        events = _events(client, url)
                        assert sum(e['type'] == 'approval.decided' for e in events) == 1
                        delivered = [e['group_ids'] for e in events if e['type'] == 'execution.succeeded']
                        assert delivered == [['1'], ['2']]
                        print(fault, delivered, after['revision'], flush=True)
