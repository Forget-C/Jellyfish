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
            for text, reason in [('阵', None), ('雨' * 256, self.server.reason)]:
                chunk = {'choices': [{'index': 0, 'delta': {'content': text}, 'finish_reason': reason}]}
                self.wfile.write(f'data: {json.dumps(chunk)}\n\n'.encode())
                self.wfile.flush()
                if not release.wait(10):
                    return
            self.wfile.write(b'data: [DONE]\n\n')

    with ThreadingHTTPServer(('127.0.0.1', 0), Stream) as server:
        thread = Thread(target=server.serve_forever)
        thread.start()
        try:
            yield server, requests, release
        finally:
            release.set()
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
