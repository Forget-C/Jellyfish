"""普通轮次用真实回环分段响应，同时从公开入口重读。"""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from threading import Event, Thread

import pytest

from app.models.llm import Model, Provider
from tests.chat_events import read_chat_events, wait_for_chat_event
from tests.test_lab_chat_compaction_api import canvas_client, canvas_file_store, lab


@pytest.fixture
def segments():
    requests, release = [], Event()

    class Stream(BaseHTTPRequestHandler):
        def do_POST(self):
            requests.append(json.loads(self.rfile.read(int(self.headers['Content-Length']))))
            self.send_response(200)
            self.send_header('Content-Type', 'text/event-stream')
            self.end_headers()
            if self.path.endswith('/responses'):
                for text in ['阵', '雨']:
                    chunk = {'type': 'response.output_text.delta', 'delta': text}
                    self.wfile.write(f'data: {json.dumps(chunk)}\n\n'.encode())
                    self.wfile.flush()
                    if not release.wait(10):
                        return
                if self.server.reason == 'responses_refused':
                    self.wfile.write(b'data: {"type":"response.completed","response":{"status":"completed",'
                                     b'"output":[{"type":"message","content":[{"type":"refusal"}]}]}}\n\n')
                    return
                self.wfile.write(b'data: {"type":"response.incomplete","response":{"status":"incomplete"}}\n\n')
                return
            chunks = [('阵', None), ('雨' * 256, self.server.reason)]
            if self.server.reason == 'dense':
                chunks = [('阵', None), ('转', None)] + [('小雨', None)] * 512 + [('晴', 'stop')]
            for text, reason in chunks:
                chunk = {'choices': [{'index': 0, 'delta': {'content': text}, 'finish_reason': reason}]}
                self.wfile.write(f'data: {json.dumps(chunk)}\n\n'.encode())
                self.wfile.flush()
                if not release.wait(10):
                    return
                if text == '转' and not self.server.resume.wait(10):
                    return
            self.wfile.write(b'data: [DONE]\n\n')

    with ThreadingHTTPServer(('127.0.0.1', 0), Stream) as server:
        server.resume = Event()
        thread = Thread(target=server.serve_forever)
        thread.start()
        try:
            yield server, requests, release
        finally:
            release.set()
            server.resume.set()
            server.shutdown()
            thread.join()


@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('reason', ['stop', 'length', 'refusal', 'cancelled', 'responses', 'responses_refused'])
async def test_first_segment_before_provider_finishes(lab, segments, reason):
    client, url = lab
    server, requests, release = segments
    server.reason = reason
    async with client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).base_url = f'http://127.0.0.1:{server.server_port}/v1'
        model = await db.get(Model, 'lab-text')
        model.capability_profile = {}
        if reason.startswith('responses'):
            model.params = {'use_responses_api': True}
    response = await client.post(url + '/turns', json={'request_id': 'sky', 'text': '天气'})
    assert response.status_code == 202
    first = await wait_for_chat_event(client, url, 'sky', 'message.updated', 'turn.failed')
    release.set()
    assert first['payload']['text'] == '阵'
    terminal = await wait_for_chat_event(client, url, 'sky', 'turn.completed', 'turn.failed')
    request, = requests
    assert request['stream'] and request['max_output_tokens' if reason.startswith('responses') else 'max_tokens'] > 0
    if reason != 'stop':
        assert terminal['type'] == 'turn.failed'
        return
    assert terminal['type'] == 'turn.completed'
    events = await read_chat_events(client, url)
    snapshot = (await client.get(url + '/snapshot')).json()['data']
    updates = [e['payload'] for e in events if e['type'] == 'message.updated']
    assert updates == [{'mode': 'replace', 'text': '阵'}, {'mode': 'append', 'text': '雨' * 256}]
    assert snapshot['history']['messages'][-1]['content'] == terminal['payload']['text'] == '阵' + '雨' * 256
    for field in ('_execution_progress', 'operation_id', 'local-test-key', 'authorized_scope', 'initiator'):
        assert field not in str((events, snapshot))


@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_turn_cannot_exceed_model_output(lab, segments):
    client, url = lab
    server, requests, release = segments
    release.set()
    server.reason = 'stop'
    async with client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).base_url = f'http://127.0.0.1:{server.server_port}/v1'
        model = await db.get(Model, 'lab-text')
        model.capability_profile = {'max_output_tokens': 8}
        model.params = {'max_tokens': 9}
    response = await client.post(url + '/turns', json={'request_id': 'sky', 'text': '天气'})
    assert response.status_code == 202
    terminal = await wait_for_chat_event(client, url, 'sky', 'turn.completed', 'turn.failed')
    assert not requests
    assert terminal['type'] == 'turn.failed'


@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_dense_reply_resumes_from_first_snapshot(lab, segments):
    client, url = lab
    server, requests, release = segments
    server.reason = 'dense'
    async with client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).base_url = f'http://127.0.0.1:{server.server_port}/v1'
        (await db.get(Model, 'lab-text')).capability_profile = {}
    body = {'request_id': 'dense', 'text': '天气'}
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    first = await wait_for_chat_event(client, url, 'dense', 'message.updated')
    saved = (await client.get(url + '/snapshot')).json()['data']
    assert saved['cursor'] == first['cursor']
    assert saved['history']['partial_reply'] == '阵'
    release.set()
    replaced = await wait_for_chat_event(client, url, 'dense', 'message.updated', after=saved['cursor'])
    assert replaced['payload'] == {'mode': 'replace', 'text': '阵转'}
    refreshed = (await client.get(url + '/snapshot')).json()['data']
    assert refreshed['history']['partial_reply'] == '阵转'
    server.resume.set()
    terminal = await wait_for_chat_event(client, url, 'dense', 'turn.completed', after=saved['cursor'])
    tail = await read_chat_events(client, url, after=saved['cursor'])
    updates = [e['payload'] for e in tail if e['type'] == 'message.updated']
    assert 1 < len(updates) < 50
    assert sum(len(u['text']) for u in updates) <= 1280
    assert await read_chat_events(client, url, after=saved['cursor']) == tail
    assert await read_chat_events(client, url, after=refreshed['cursor']) == tail[1:]
    text = saved['history']['partial_reply']
    for update in updates:
        text = text + update['text'] if update['mode'] == 'append' else update['text']
    assert text == terminal['payload']['text'] == '阵转' + '小雨' * 512 + '晴'
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    final = (await client.get(url + '/snapshot')).json()['data']
    assert final['history']['messages'][-1]['content'] == text
    assert await read_chat_events(client, url, after=terminal['cursor']) == []
    assert len(requests) == 1
