"""S02e.5 T-01、T-02。用本地两种流协议核实试模实收、回执与轮次隔离。"""

from contextlib import closing
from http.server import BaseHTTPRequestHandler
import json
import sqlite3
from threading import Event
from time import monotonic, sleep

import pytest

from tests.simplification_baseline import workload


def _stream(requests, _case):
    class Trial(BaseHTTPRequestHandler):
        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
            requests.append((self.path, body))
            self.send_response(200)
            self.send_header('Content-Type', 'text/event-stream')
            self.end_headers()
            if self.path.endswith('/responses'):
                chunks = [{'type': 'response.output_text.delta', 'delta': '雨'},
                          {'type': 'response.output_text.delta', 'delta': '停'},
                          {'type': 'response.completed', 'response': {'status': 'completed',
                           'usage': {'input_tokens': 9, 'output_tokens': 2}}}]
            else:
                chunks = [{'choices': [{'index': 0, 'delta': {'content': text}, 'finish_reason': reason}]}
                          for text, reason in [('雨', None), ('停', 'stop')]]
            for index, chunk in enumerate(chunks):
                self.wfile.write(f'data: {json.dumps(chunk)}\n\n'.encode())
                self.wfile.flush()
                if not index:
                    sleep(.4)
    return Trial


def _submit(client, url, key, model, text):
    def send():
        return client.post(url + '/turns', headers={'Idempotency-Key': key},
                           json={'model_id': model, 'content': text})

    accepted = send()
    assert accepted.status_code == 202, accepted.text
    receipt = accepted.json()['data']
    deadline = monotonic() + 8
    first = False
    while monotonic() < deadline:
        result = client.get(url + '/events', params={'after': receipt['cursor'], 'follow': False})
        events = [json.loads(line[6:]) for line in result.text.splitlines() if line.startswith('data: ')]
        assert {e['turn_id'] for e in events} == {receipt['turn_id']}
        assert '_execution_progress' not in result.text
        if events[-1]['type'] in ('turn.completed', 'turn.failed'):
            assert send().json()['data'] == receipt
            if events[-1]['type'] == 'turn.completed':
                assert first
            return events[-1]
        if events[-1]['type'] == 'message.updated':
            first |= events[-1]['payload']['text'] == '雨'
        sleep(.02)
    pytest.fail(result.text)


def test_direct_text_trial():
    with workload(None, provider_handler=_stream) as (client, database, requests, _):
        session = client.post('/api/v1/studio/experiment-sessions', json={'lab_type': 'text'}).json()['data']['id']
        url = '/api/v1/studio/chat/sessions/text/' + session
        with closing(sqlite3.connect(database)) as db:
            db.execute("""INSERT INTO models (id, name, category, provider_id, params, description, created_by)
                          VALUES ('second', 'gpt-4.1', 'text', 'provider', ?, '', '')""",
                       (json.dumps({'temperature': 0.3, 'max_tokens': 128, 'use_responses_api': True}),))
            db.commit()
            assert _submit(client, url, 'one', 'model', '旧轮标记')['type'] == 'turn.completed'
            assert _submit(client, url, 'two', 'second', '角色 旅人，地点 山谷。')['type'] == 'turn.completed'
            snapshot = client.get(url + '/snapshot')
            assert '_execution_progress' not in snapshot.text
            messages = snapshot.json()['data']['history']['messages']
            assert [m['content'] for m in messages] == ['旧轮标记', '雨停', '角色 旅人，地点 山谷。', '雨停']
            assert [m['payload']['input_snapshot']['model_id'] for m in messages[::2]] == ['model', 'second']
            assert db.execute('SELECT count(*) FROM tasks').fetchone()[0] == 0
            (path, chat), (path2, response) = requests
            assert path == '/v1/chat/completions' and path2 == '/v1/responses'
            assert chat['model'] == 'gpt-4o' and chat['messages'] == [{'role': 'user', 'content': '旧轮标记'}]
            assert response == {'model': 'gpt-4.1', 'temperature': 0.3, 'max_output_tokens': 128, 'stream': True,
                                'input': [{'role': 'user', 'content': '角色 旅人，地点 山谷。'}]}
            assert chat['max_tokens'] > 0
            states = [json.loads(row[0])['_execution_progress'] for row in db.execute(
                "SELECT payload FROM experiment_messages WHERE role='user' ORDER BY sequence")]
            for state in states:
                assert state['layers']['operation']['settled']['requests'] == 1
                assert state['layers']['task']['limits']['requests'] == 1
            assert states[1]['layers']['operation']['settled']['output'] == 2


def test_text_trial_rejects_non_trial_input_and_limits():
    with workload(None, provider_handler=_stream) as (client, database, requests, _):
        session = client.post('/api/v1/studio/experiment-sessions', json={'lab_type': 'text'}).json()['data']['id']
        url = '/api/v1/studio/chat/sessions/text/' + session
        with closing(sqlite3.connect(database)) as db:
            def configure(params, caps):
                db.execute('UPDATE models SET params=?, capability_profile=?', (json.dumps(params), json.dumps(caps)))
                db.commit()

            configure({}, {'native_streaming': False})
            refused = client.post(url + '/turns', json={'model_id': 'model', 'content': '角色 旅人，地点 山谷。'},
                                  headers={'Idempotency-Key': 'unsupported'})
            assert refused.status_code == 422 and 'streaming text' in refused.text
            assert not requests
            for key, params, caps in (
                ('input', {}, {'max_input_tokens': 3}),
                ('output', {'max_tokens': 128}, {'max_output_tokens': 64}),
                ('context', {'max_tokens': 128}, {'context_window': 128}),
                ('tool', {'extra_body': {'tools': [{'type': 'function', 'name': '旧工具标记'}]}}, {}),
                ('history', {'use_responses_api': True, 'previous_response_id': 'resp_old'}, {}),
                ('summary', {'use_responses_api': True, 'model_kwargs': {'instructions': '聊天摘要标记'}}, {}),
            ):
                configure(params, caps)
                failure = _submit(client, url, key, 'model', '角色 旅人，地点 山谷。')
                assert failure['type'] == 'turn.failed', key
                assert failure['payload']['message']['payload']['error']['code'] == 'text_trial_limit'
                assert not requests
            assert db.execute('SELECT count(*) FROM tasks').fetchone()[0] == 0


def test_text_trial_resumes_committed_batches():
    """The first two checkpoints must be readable before the provider sends its last chunk."""
    second, finish = Event(), Event()

    def provider(requests, _case):
        class Rain(BaseHTTPRequestHandler):
            def do_POST(self):
                requests.append(json.loads(self.rfile.read(int(self.headers['Content-Length']))))
                self.send_response(200)
                self.send_header('Content-Type', 'text/event-stream')
                self.end_headers()
                for text in ['阵', '转', *(['小雨'] * 512), '晴']:
                    reason = 'stop' if text == '晴' else None
                    chunk = {'choices': [{'index': 0, 'delta': {'content': text}, 'finish_reason': reason}]}
                    self.wfile.write(f'data: {json.dumps(chunk)}\n\n'.encode())
                    self.wfile.flush()
                    if text == '阵' and not second.wait(10):
                        return
                    if text == '转' and not finish.wait(10):
                        return
                self.wfile.write(b'data: [DONE]\n\n')
        return Rain

    with workload(None, provider_handler=provider) as (client, _database, requests, _):
        session = client.post('/api/v1/studio/experiment-sessions', json={'lab_type': 'text'}).json()['data']['id']
        url = '/api/v1/studio/chat/sessions/text/' + session
        receipt = client.post(url + '/turns', headers={'Idempotency-Key': 'long'},
                              json={'model_id': 'model', 'content': '天气'}).json()['data']

        def snapshot_at(prefix):
            deadline = monotonic() + 15
            while monotonic() < deadline:
                snapshot = client.get(url + '/snapshot').json()['data']
                if prefix is None:
                    if not snapshot['history']['active_turn_ids']:
                        return snapshot
                elif snapshot['history']['messages'][0]['payload'].get('partial_text') == prefix:
                    return snapshot
                sleep(.03)
            pytest.fail(str(snapshot))

        def events(after):
            result = client.get(url + '/events', params={'after': after, 'follow': False})
            return [json.loads(line[6:]) for line in result.text.splitlines() if line.startswith('data: ')]

        try:
            first = snapshot_at('阵')
            target = '/api/v1/studio/experiment-sessions/' + session
            assert client.delete(target + '/messages').status_code == 409
            assert client.delete(target).status_code == 409
            second.set()
            middle = snapshot_at('阵转')
        finally:
            second.set()
            finish.set()
        final = snapshot_at(None)
        expected = '阵转' + '小雨' * 512 + '晴'
        assert final['history']['messages'][-1]['content'] == expected
        assert 'partial_text' not in final['history']['messages'][0]['payload']
        older = client.get(url + '/snapshot', params={'page': 2, 'page_size': 1}).json()['data']
        assert older['history']['messages'] == final['history']['messages'][:1]
        for snap in (first, middle):
            tail = events(snap['cursor'])
            assert events(snap['cursor']) == tail
            assert tail[-1]['type'] == 'turn.completed' and tail[-1]['payload']['text'] == expected
            assert tail[-1]['cursor'] == final['cursor']
            assert {e['turn_id'] for e in tail} == {receipt['turn_id']}
            assert all(e['payload']['mode'] == 'append' for e in tail[:-1])
            prefix = snap['history']['messages'][0]['payload']['partial_text']
            assert prefix + ''.join(e['payload']['text'] for e in tail[:-1]) == expected
            assert len(tail) < 100
        assert len(requests) == 1


def _terminal_stream(requests, delay):
    class Terminal(BaseHTTPRequestHandler):
        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
            requests.append(body)
            case = body['messages'][0]['content']
            self.send_response(200)
            self.send_header('Content-Type', 'text/event-stream')
            self.end_headers()

            def emit(chunk):
                self.wfile.write(f'data: {json.dumps(chunk)}\n\n'.encode())
                self.wfile.flush()

            def part(text, reason=None):
                emit({'choices': [{'index': 0, 'delta': {'content': text}, 'finish_reason': reason}]})

            if case == 'blank':
                part('   ', 'stop')
                return
            part('雨')
            sleep(delay or .4)
            if case in ('failed', 'disconnect'):
                emit({'usage': {'prompt_tokens': 8, 'completion_tokens': 0}, 'choices': []})
            if case == 'failed':
                emit({'error': {'message': 'private'}})
            elif case == 'disconnect':
                return
            elif case == 'partial':
                part('停')
                self.wfile.write(b'data: [DONE]\n\n')
            elif case == 'refusal':
                emit({'choices': [{'index': 0, 'delta': {'refusal': '无法继续'}, 'finish_reason': 'stop'}]})
            else:
                part('停', case)
    return Terminal


def test_text_trial_requires_complete_result():
    with workload(None, provider_handler=_terminal_stream) as (client, database, requests, _):
        session = client.post('/api/v1/studio/experiment-sessions', json={'lab_type': 'text'}).json()['data']['id']
        url = '/api/v1/studio/chat/sessions/text/' + session
        cases = (
            ('length', 'response_truncated', '雨停'),
            ('content_filter', 'provider_refused', '雨停'),
            ('refusal', 'provider_refused', '雨'),
            ('blank', 'empty_response', '   '),
            ('failed', 'provider_failed', '雨'),
            ('disconnect', 'stream_result_unknown', '雨'),
            ('partial', 'stream_result_unknown', '雨停'),
            ('stop', None, '雨停'),
        )
        for case, code, content in cases:
            event = _submit(client, url, case, 'model', case)
            assert event['type'] == ('turn.failed' if code else 'turn.completed'), case
            message = event['payload']['message']
            assert message['payload'].get('error', {}).get('code') == code
            if code == 'stream_result_unknown':
                retry = client.post(url + '/turns', headers={'Idempotency-Key': case + '-again'},
                                    json={'model_id': 'model', 'content': case})
                assert retry.status_code == 409
            assert 'private' not in json.dumps(event)
            history = client.get(url + '/snapshot').json()['data']['history']
            saved = history['messages'][-1]
            assert saved['content'] == message['content'] == content
            assert saved['payload'].get('error') == message['payload'].get('error')
            assert saved['payload']['interaction_run_id'] == event['turn_id']
            assert saved['status'] == ('failed' if code else 'succeeded')
        assert len(requests) == len(cases)
        with closing(sqlite3.connect(database)) as db:
            assert db.execute('SELECT count(*) FROM tasks').fetchone()[0] == 0
            progress = [json.loads(row[0])['_execution_progress'] for row in db.execute(
                "SELECT payload FROM experiment_messages WHERE role='user' ORDER BY sequence")]
            assert [next(iter(state['requests'].values()))['finish_reason'] for state in progress] == [
                'length', 'content_filter', 'refusal', 'stop', 'failed', 'partial', 'partial', 'stop']
            for prior in progress[4:6]:
                call, = prior['calls'].values()
                assert call['usage']['input'] == 8 and call['usage']['output'] == 0
                assert call['usage']['estimated_output'] is None
            assert progress[-1]['layers']['operation']['settled']['output'] == 6
        assert client.delete('/api/v1/studio/experiment-sessions/' + session + '/messages').is_success
        retry = client.post(url + '/turns', headers={'Idempotency-Key': 'cleared'},
                            json={'model_id': 'model', 'content': 'disconnect'})
        assert retry.status_code == 409 and len(requests) == len(cases)


def test_text_trial_stop_precedes_late_provider_error():
    release = Event()

    def provider(requests, _case):
        class Trial(BaseHTTPRequestHandler):
            def do_POST(self):
                requests.append(json.loads(self.rfile.read(int(self.headers['Content-Length']))))
                self.send_response(200)
                self.send_header('Content-Type', 'text/event-stream')
                self.end_headers()
                self.wfile.write(b'data: {"choices":[{"index":0,"delta":{"content":"first"}}]}\n\n')
                self.wfile.flush()
                release.wait(10)
                self.wfile.write(b'data: {"error":{"message":"private"}}\n\n')
        return Trial

    with workload(None, provider_handler=provider) as (client, database, requests, _):
        session = client.post('/api/v1/studio/experiment-sessions', json={'lab_type': 'text'}).json()['data']['id']
        url = '/api/v1/studio/chat/sessions/text/' + session

        def send():
            return client.post(url + '/turns', headers={'Idempotency-Key': 'stop'},
                               json={'model_id': 'model', 'content': '天气'}).json()['data']

        receipt = send()
        stop = url + '/turns/' + receipt['turn_id'] + '/stop'
        try:
            deadline = monotonic() + 8
            while monotonic() < deadline:
                before = client.get(url + '/snapshot').json()['data']
                if before['history']['messages'][0]['payload'].get('partial_text') == 'first':
                    break
                sleep(.03)
            else:
                pytest.fail(str(before))
            assert client.post(stop, json={}).json()['data']['status'] == 'cancelled'
        finally:
            release.set()
        deadline = monotonic() + 8
        while monotonic() < deadline:
            history = client.get(url + '/snapshot').json()['data']['history']
            if not history['active_turn_ids']:
                break
            sleep(.03)
        assert not history['active_turn_ids']
        saved = history['messages'][-1]
        assert saved['content'] == 'first'
        assert saved['status'] == 'cancelled'
        assert client.post(stop, json={}).json()['data']['status'] == 'cancelled'
        assert send() == receipt
        events = client.get(url + '/events', params={'after': before['cursor'], 'follow': False})
        assert [json.loads(line[6:])['type'] for line in events.text.splitlines()
                if line.startswith('data: ')] == ['turn.stopped']
        assert len(requests) == 1
        with closing(sqlite3.connect(database)) as db:
            assert db.execute('SELECT count(*) FROM tasks').fetchone()[0] == 0
