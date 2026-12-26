"""M-01。两个窗口同时进入同一会话受理锁，另一会话独立实发。"""

from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler
import json
import os
from threading import Event
from time import monotonic, sleep

import pymysql
import pytest

from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url
from tests.simplification_baseline import workload


def _echo(requests, release):
    class Echo(BaseHTTPRequestHandler):
        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
            requests.append(body)
            assert release.wait(15)
            self.send_response(200)
            self.send_header('Content-Type', 'text/event-stream')
            self.end_headers()
            reply = '收到' + body['messages'][-1]['content']
            chunk = {'choices': [{'index': 0, 'delta': {'content': reply}, 'finish_reason': 'stop'}]}
            self.wfile.write(f'data: {json.dumps(chunk)}\n\ndata: [DONE]\n\n'.encode())

    return Echo


def _wait(ready):
    deadline = monotonic() + 10
    while not ready():
        assert monotonic() < deadline
        sleep(.02)


def _session(client, kind):
    sid = client.post('/api/v1/studio/experiment-sessions', json={'lab_type': kind}).raise_for_status().json()['data']['id']
    return f'/api/v1/studio/chat/sessions/{kind}/{sid}'


def _send(client, path, key, text):
    headers = {'Idempotency-Key': key}
    if '/sessions/chat/' in path:
        body = {'request_id': key, 'text': text}
    else:
        body = {'model_id': 'model', 'content': text}
    return client.post(path + '/turns', json=body, headers=headers, timeout=15)


def _check_delivery(client, cursor, url, accepted, prompt, kind):
    def events():
        response = client.get(url + '/events', params={'follow': False, 'after': accepted['cursor']})
        return [json.loads(line[6:]) for line in response.raise_for_status().text.splitlines() if line.startswith('data: ')]

    _wait(lambda: events()[-1]['type'] in ('turn.completed', 'turn.failed'))
    records = events()
    assert {event['turn_id'] for event in records} == {accepted['turn_id']}
    assert [event['type'] for event in records].count('turn.accepted') == 1
    assert records[-1]['type'] == 'turn.completed', records
    messages = client.get(url + '/snapshot').raise_for_status().json()['data']['history']['messages']
    assert [m['content'] for m in messages] == [prompt, '收到' + prompt]
    if kind == 'chat':
        assert messages[0]['payload']['models']['text'] == 'model'
    cursor.execute("SELECT payload FROM experiment_messages WHERE session_id=%s AND role='user'", url.split('/')[-1])
    row, = cursor.fetchall()
    state = json.loads(row[0])['_execution_progress']
    assert state['layers']['operation']['settled']['requests'] == 1


def _race(client, db, kind, mode, reverse, requests, release):
    path, other = _session(client, kind), _session(client, kind)
    commands = [('same', '甲'), ('other' if mode == 'busy' else 'same', '甲' if mode == 'same' else '乙')]
    if reverse:
        commands.reverse()
    with ThreadPoolExecutor(2) as pool, db.cursor() as cursor:
        # 只控制锁释放时刻，不代写任何业务状态。两名等待者必须同时存在。
        cursor.execute('SELECT id FROM experiment_sessions WHERE id=%s FOR UPDATE', path.split('/')[-1])
        assert cursor.fetchone()

        def blocked():
            cursor.execute('SELECT COUNT(DISTINCT requesting_thread_id) FROM performance_schema.data_lock_waits '
                           'WHERE blocking_thread_id=PS_CURRENT_THREAD_ID()')
            return cursor.fetchone()[0]

        try:
            first = pool.submit(_send, client, path, *commands[0])
            _wait(lambda: blocked() == 1)
            second = pool.submit(_send, client, path, *commands[1])
            _wait(lambda: blocked() == 2)
            if not reverse:
                independent = _send(client, other, 'same', '丙')
                _wait(lambda: len(requests) == 1)
            assert not first.done() and not second.done()
        finally:
            db.rollback()
        if reverse:
            _wait(lambda: len(requests) == 1)
            independent = _send(client, other, 'same', '丙')
        assert independent.status_code == 202, independent.text
        responses = [first.result(), second.result()]
        assert sorted(r.status_code for r in responses) == [202, 202 if mode == 'same' else 409], [r.text for r in responses]
        index = next(i for i, r in enumerate(responses) if r.status_code == 202)
        winner = commands[index]
        receipt = responses[index].json()['data']
        if mode == 'same':
            assert responses[0].json()['data'] == responses[1].json()['data']
        assert _send(client, path, *winner).json()['data'] == receipt
        _wait(lambda: len(requests) == 2)
        expected = [winner[1], '丙'] if reverse else ['丙', winner[1]]
        assert [r['messages'][-1]['content'] for r in requests] == expected
        assert all(r['model'] == 'gpt-4o' for r in requests)
        if kind == 'chat':
            models = path.replace('/sessions/chat/', '/sessions/lab/') + '/models'
            assert client.patch(models, json={'text': 'second'}).raise_for_status().json()['data']['text'] == 'second'
            assert _send(client, path, *winner).json()['data'] == receipt
            if mode == 'conflict':
                assert _send(client, path, *commands[1 - index]).status_code == 409
        release.set()
        for url, accepted, prompt in ((path, receipt, winner[1]), (other, independent.json()['data'], '丙')):
            _check_delivery(client, cursor, url, accepted, prompt, kind)
            db.rollback()
        assert len(requests) == 2
        print(kind, mode, reverse, winner, receipt, independent.json()['data'])


@pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires fresh isolated MySQL 8')
def test_concurrent_admission():
    release = Event()
    with workload(release, mysql=True, provider_handler=_echo) as (client, _, requests, _):
        target = isolated_mysql_url(os.environ[TARGET_ENV])
        with pymysql.connect(**target.translate_connect_args(username='user')) as db:
            with db.cursor() as cursor:
                cursor.execute("INSERT INTO models (id, name, category, provider_id, params, description, created_by) "
                               "VALUES ('second', 'gpt-4.1', 'text', 'provider', '{}', '', '')")
                db.commit()
            for kind, mode in [('chat', 'same'), ('chat', 'conflict'), ('chat', 'busy'), ('text', 'same'), ('text', 'conflict')]:
                for reverse in (False, True):
                    release.clear()
                    requests.clear()
                    try:
                        _race(client, db, kind, mode, reverse, requests, release)
                    finally:
                        release.set()
