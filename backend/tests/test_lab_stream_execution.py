"""普通轮次用真实回环分段响应，同时从公开入口重读。"""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import asyncio
from datetime import timedelta
import json
import sqlite3
from threading import Event, Thread

import httpx
import pytest

from sqlalchemy import event

from app.models.llm import Model, Provider
from app.services.chat import turn_recovery
from app.task_worker import TaskWorker
from tests.chat_events import read_chat_events, wait_for_chat_event
from tests.test_lab_chat_compaction_api import canvas_client, canvas_file_store, lab


@pytest.fixture
def segments():
    requests, release = [], Event()

    class Stream(BaseHTTPRequestHandler):
        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
            requests.append(body)
            if self.server.reason == 'unknown':
                return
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
            if self.server.reason in ('empty', 'partial', 'eof'):
                chunks = chunks[:int(self.server.reason != 'empty')]
            if self.server.reason == 'dense':
                chunks = [('阵', None), ('转', None)] + [('小雨', None)] * 512 + [('晴', 'stop')]
            if self.server.reason == 'revoked':
                chunks = [('阵', None), ('雨', 'stop')]
            if body['model'] == 'other-text':
                chunks = [('晴', None), ('天', 'stop')]
            for text, reason in chunks:
                if getattr(self.server, "usage", None):
                    report = json.dumps({"choices": [], "usage": self.server.usage})
                    self.wfile.write(f"data: {report}\n\n".encode())
                chunk = {'choices': [{'index': 0, 'delta': {'content': text}, 'finish_reason': reason}]}
                if reason:
                    chunk['choices'].extend(getattr(self.server, 'extra_choices', ()))
                if reason == 'tool_calls':
                    chunk['choices'][0]['delta'] = {'tool_calls': [{
                        'index': 0, 'id': 'late-image', 'type': 'function',
                        'function': {'name': 'generate_image', 'arguments': '{"prompt":"rain"}'},
                    }]}
                self.wfile.write(f'data: {json.dumps(chunk)}\n\n'.encode())
                self.wfile.flush()
                if not release.wait(10):
                    return
                if text == '转' and not self.server.resume.wait(10):
                    return
            if self.server.reason == 'eof' and body['model'] != 'other-text':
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


@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('reason', ['partial', 'empty', 'unknown', 'eof'])
async def test_interrupted_reply_excluded_from_next_request(lab, segments, reason):
    client, url = lab
    server, requests, release = segments
    server.reason = reason
    async with client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).base_url = f'http://127.0.0.1:{server.server_port}/v1'
        (await db.get(Model, 'lab-text')).capability_profile = {}
    body = {'request_id': 'cut', 'text': '天气'}
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    if reason in ('partial', 'eof'):
        await wait_for_chat_event(client, url, 'cut', 'message.updated')
    release.set()
    end = await wait_for_chat_event(client, url, 'cut', 'turn.failed', 'turn.completed')
    assert end['type'] == 'turn.failed'
    assert end['payload']['error_code'] == ('LAB_DISPATCH_UNKNOWN' if reason == 'unknown' else 'LAB_REPLY_INCOMPLETE')
    saved = (await client.get(url + '/snapshot')).json()['data']['history']['messages'][-1]
    assert saved['status'] == 'failed'
    assert saved['content'] == end['payload']['text'] == ('阵' if reason in ('partial', 'eof') else '')
    events = await read_chat_events(client, url)
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    assert await read_chat_events(client, url) == events
    server.reason = 'stop'
    assert (await client.post(url + '/turns', json={'request_id': 'new', 'text': '继续'})).status_code == 202
    await wait_for_chat_event(client, url, 'new', 'turn.completed')
    assert len(requests) == 2
    assert '阵' not in str(requests[-1]['messages'])


@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('boundary', ['message', 'event', 'changed', 'conflict', 'wrong_basis', 'missing', 'receipt'])
async def test_worker_finishes_saved_reply_once(lab, segments, monkeypatch, boundary, tmp_path):
    client, url = lab
    server, requests, release = segments
    server.reason = 'stop'
    release.set()
    async with client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).base_url = f'http://127.0.0.1:{server.server_port}/v1'
        (await db.get(Model, 'lab-text')).capability_profile = {}
    with sqlite3.connect(tmp_path / "canvas.db") as conn:
        target = ("experiment_messages WHEN NEW.role='assistant' AND NEW.status='completed'"
                  if boundary == 'message' else "experiment_session_events WHEN NEW.kind='turn.completed'")
        trigger = ("UPDATE OF chat_execution ON experiment_sessions "
                   "WHEN json_type(NEW.chat_execution,'$.received')='object'"
                   if boundary == 'receipt' else f'INSERT ON {target}')
        conn.execute(f"CREATE TRIGGER block_finish BEFORE {trigger} "
                     "BEGIN SELECT RAISE(ABORT, 'interrupted'); END")
    interrupted = Event()

    @event.listens_for(client.canvas_sessions.kw['bind'].sync_engine, 'handle_error')
    def notice_abort(context):
        if 'interrupted' in str(context.original_exception):
            interrupted.set()

    body = {'request_id': 'saved', 'text': '天气'}
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    await wait_for_chat_event(client, url, 'saved', 'message.updated')
    assert await asyncio.to_thread(interrupted.wait, 5)
    pending = (await client.get(url + '/snapshot')).json()['data']
    if boundary != 'receipt':
        assert pending['history']['messages'][-1]['payload']['reply_status'] == 'received'
    assert pending['history']['active_turn'] == 'saved'
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    with sqlite3.connect(tmp_path / "canvas.db") as conn:
        conn.execute("DROP TRIGGER block_finish")
        # 收紧到仅容纳原请求。缺失正文另保留可用余额，证明接管不会重发。
        if boundary != 'missing':
            conn.execute("UPDATE experiment_messages SET payload=json_set(payload,"
                         "'$._execution_progress.layers.operation.limits.requests',1,"
                         "'$._execution_progress.layers.task.limits.requests',1) WHERE role='user'")
        if boundary == 'conflict':
            conn.execute("UPDATE experiment_sessions SET chat_execution=json_set(chat_execution,"
                         "'$.received.text','冲突正文')")
        elif boundary == 'missing':
            conn.execute("UPDATE experiment_sessions SET chat_execution=json_remove(chat_execution,'$.received')")
        elif boundary == 'wrong_basis':
            conn.execute("UPDATE experiment_messages SET payload=json_set(payload,"
                         "'$._execution_progress.requests.' || json_extract(payload,"
                         "'$._execution_progress.reply_request') || '.basis', 'other') WHERE role='user'")
    async with client.canvas_sessions.begin() as db:
        if boundary == 'changed':
            (await db.get(Model, 'lab-text')).name = 'different'
    await take_over(client, monkeypatch)
    events = await read_chat_events(client, url, after=pending['cursor'])
    end, = events
    valid = boundary in ('message', 'event')
    assert end['type'] == ('turn.completed' if valid else 'turn.failed')
    saved = (await client.get(url + '/snapshot')).json()['data']['history']
    expected = '阵' + '雨' * 256 if valid else ''
    if boundary in ('conflict', 'wrong_basis', 'missing'):
        assert end['payload']['error_code'] == 'LAB_REPLY_INCOMPLETE'
    if boundary == 'receipt':
        assert end['payload']['error_code'] == 'LAB_DISPATCH_UNKNOWN'
        expected = pending['history']['partial_reply']
    assert saved['messages'][-1]['content'] == end['payload']['text'] == expected
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    assert await read_chat_events(client, url, after=pending['cursor']) == events
    assert len(requests) == 1


async def take_over(client, monkeypatch):
    clock = turn_recovery.now
    monkeypatch.setattr(turn_recovery, 'now', lambda: clock() + timedelta(minutes=2))
    worker = TaskWorker(client.canvas_sessions)
    try:
        await worker.tick()
        await asyncio.gather(*list(worker.chat_jobs.values()))
    finally:
        worker.text_pool.shutdown(wait=True)


@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_expired_partial_reply_preserves_visible_text(lab, segments, monkeypatch):
    client, url = lab
    server, requests, release = segments
    server.reason = 'stop'
    async with client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).base_url = f'http://127.0.0.1:{server.server_port}/v1'
        (await db.get(Model, 'lab-text')).capability_profile = {}
    body = {'request_id': 'pending', 'text': '天气'}
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    first = await wait_for_chat_event(client, url, 'pending', 'message.updated')
    await take_over(client, monkeypatch)
    release.set()
    await asyncio.sleep(.1)
    end = await wait_for_chat_event(client, url, 'pending', 'turn.failed')
    assert end['payload']['error_code'] == 'LAB_DISPATCH_UNKNOWN'
    assert end['payload']['text'] == first['payload']['text'] == '阵'
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    assert await read_chat_events(client, url, after=first['cursor']) == [end]
    assert len(requests) == 1


@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('reason', ['stop', 'tool_calls'])
async def test_stop_keeps_visible_reply_and_reason(lab, segments, reason):
    client, url = lab
    server, requests, release = segments
    server.reason = reason
    async with client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).base_url = f'http://127.0.0.1:{server.server_port}/v1'
        (await db.get(Model, 'lab-text')).capability_profile = {'tool_calling': {'declaration': 'supported'}}
    body = {'request_id': 'halt', 'text': '天气'}
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    first = await wait_for_chat_event(client, url, 'halt', 'message.updated')
    stop = url.replace('/sessions/chat/', '/sessions/lab/') + '/turns/halt/stop'
    for _ in range(2):
        assert (await client.post(stop)).json()['data']['active_turn'] is None
    release.set()
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    await asyncio.sleep(.25)
    end, = await read_chat_events(client, url, after=first['cursor'])
    assert end['type'] == 'turn.stopped'
    assert end['payload']['reason'] == 'user_requested'
    history = (await client.get(url + '/snapshot')).json()['data']['history']
    assert history['active_turn'] is None
    reply = history['messages'][-1]
    assert reply['status'] == 'stopped'
    assert reply['content'] == end['payload']['text'] == '阵'
    assert reply['payload']['reason'] == 'user_requested'
    assert len(requests) == 1
    if reason == 'tool_calls':
        assert any(t['function']['name'] == 'generate_image' for t in requests[0]['tools'])
        assert not history['tool_calls'].get('halt')


@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('leave', ['close', 'unsubscribe'])
async def test_leaving_page_does_not_stop_reply(lab, segments, leave):
    from app.main import app

    client, url = lab
    server, requests, release = segments
    server.reason = 'stop'
    async with client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).base_url = f'http://127.0.0.1:{server.server_port}/v1'
        (await db.get(Model, 'lab-text')).capability_profile = {}
    body = {'request_id': 'away', 'text': '天气'}
    subscribed = asyncio.Event()

    async def observe(scope, receive, send):
        async def forward(message):
            await send(message)
            if b'event: message.updated' in message.get('body', b''):
                subscribed.set()
        await app(scope, receive, forward)

    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=observe), base_url=client.base_url) as page:
        assert (await page.post(url + '/turns', json=body)).status_code == 202
        first = await wait_for_chat_event(page, url, 'away', 'message.updated')
        if leave == 'unsubscribe':
            subscription = asyncio.create_task(page.get(url + '/events', params={'follow': True}))
            await asyncio.wait_for(subscribed.wait(), 5)
            subscription.cancel()
            with pytest.raises(asyncio.CancelledError):
                await subscription
            assert subscription.cancelled()
            assert (await page.get(url + '/snapshot')).json()['data']['history']['active_turn'] == 'away'
    saved = (await client.get(url + '/snapshot')).json()['data']
    assert saved['cursor'] == first['cursor']
    assert saved['history']['active_turn'] == 'away'
    assert saved['history']['partial_reply'] == '阵'
    release.set()
    end = await wait_for_chat_event(client, url, 'away', 'turn.completed', after=first['cursor'])
    history = (await client.get(url + '/snapshot')).json()['data']['history']
    assert history['messages'][-1]['content'] == end['payload']['text'] == '阵' + '雨' * 256
    assert len(requests) == 1


@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('exit_kind', ['stop', 'revoke', 'revoke_long', 'eof'])
async def test_interleaved_sessions_with_same_turn_id(lab, segments, exit_kind, tmp_path):
    from app.api.identity import get_identity_provider
    from tests.agent_validation.lab_compaction import payload
    from tests.test_agent_tool_access import Membership

    client, first = lab
    server, requests, release = segments
    server.reason = {'revoke': 'revoked', 'eof': 'eof'}.get(exit_kind, 'stop')
    async with client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).base_url = f'http://127.0.0.1:{server.server_port}/v1'
        model = await db.get(Model, 'lab-text')
        model.capability_profile = {}
        model.params = {'max_tokens': 1024}
        db.add(Model(id='second', name='other-text', provider_id='canvas-provider', category='text',
                     params={'max_tokens': 512}, capability_profile={'tool_calling': {'declaration': 'unsupported'}}))
    created = await client.post('/api/v1/studio/experiment-sessions', json={'lab_type': 'chat'})
    second = first.rsplit('/', 1)[0] + '/' + created.json()['data']['id']
    assert (await client.patch(second.replace('/sessions/chat/', '/sessions/lab/') + '/models',
                               json={'text': 'second'})).is_success
    original, other = Membership(), Membership()

    def bind(member):
        client._transport.app.dependency_overrides[get_identity_provider] = lambda: member

    for url, question, identity, prefix in [(first, '甲的天气', original, '阵'), (second, '乙的天气', other, '晴')]:
        bind(identity)
        accepted = await client.post(url + '/turns', json={'request_id': 'shared', 'text': question})
        assert accepted.status_code == 202
        update = await wait_for_chat_event(client, url, 'shared', 'message.updated', 'turn.failed')
        assert update['payload']['text'] == prefix
    if exit_kind == 'stop':
        stop = first.replace('/sessions/chat/', '/sessions/lab/') + '/turns/shared/stop'
        assert (await client.post(stop)).is_success
    elif exit_kind.startswith('revoke'):
        original.valid = False
    release.set()
    if exit_kind.startswith('revoke'):
        assert await asyncio.to_thread(original.denied.wait, 5)
    for url, expected in [(first, 'turn.stopped' if exit_kind == 'stop' else 'turn.failed'), (second, 'turn.completed')]:
        terminal = await wait_for_chat_event(client, url, 'shared', 'turn.completed', 'turn.failed', 'turn.stopped')
        assert terminal['type'] == expected
        history = (await client.get(url + '/snapshot')).json()['data']['history']
        assert history['active_turn'] is None
        assert history['messages'][-1]['content'] == terminal['payload']['text']
        if url == second:
            assert terminal['payload']['text'] == '晴天'
        events = await read_chat_events(client, url)
        assert ('甲的天气' if url == second else '乙的天气') not in str((events, history))
        assert ('阵' if url == second else '晴') not in str((events, history))
    a, b = requests
    assert a['model'] == 'selected-lab-text' and a['max_tokens'] == 1024 and a['tools']
    assert b['model'] == 'other-text' and b['max_tokens'] == 512 and not b.get('tools')
    assert '甲的天气' in str(a) and '乙的天气' not in str(a)
    assert '乙的天气' in str(b) and '甲的天气' not in str(b)

    operations = set()
    for url, limit in [(first, 1024), (second, 512)]:
        session_id = url.rsplit('/', 1)[1]
        state = (await asyncio.to_thread(payload, tmp_path / 'canvas.db', session_id, 'shared'))['_execution_progress']
        for _ in range(100):
            if all(entry['status'] != 'reserved' for entry in state['calls'].values()):
                break
            await asyncio.sleep(.02)
            state = (await asyncio.to_thread(payload, tmp_path / 'canvas.db', session_id, 'shared'))['_execution_progress']
        operations.add(state['operation_id'])
        request, = state['requests'].values()
        assert request['operation'] == state['operation_id'] and request['output'] == limit
        call, = state['calls'].values()
        for layer in state['layers'].values():
            assert layer['settled']['requests'] == 1
        if url == second:
            assert call['status'] == 'success'
            assert state['layers']['operation']['settled']['output'] == 6
        elif exit_kind == 'eof':
            assert call['status'] == 'partial'
        else:
            assert call['status'] == 'late'
    assert len(operations) == 2
    server.reason = 'stop'
    assert (await client.post(second + '/turns', json={'request_id': 'again', 'text': '再问乙'})).status_code == 202
    await wait_for_chat_event(client, second, 'again', 'turn.completed')
    assert len(requests) == 3
    followup = requests[-1]
    assert '晴天' in str(followup) and '甲的天气' not in str(followup)
    assert followup['model'] == 'other-text' and followup['max_tokens'] == 512 and not followup.get('tools')
    fresh = (await asyncio.to_thread(payload, tmp_path / 'canvas.db', second.rsplit('/', 1)[1], 'again'))['_execution_progress']
    assert fresh['operation_id'] not in operations and fresh['layers']['operation']['settled']['requests'] == 1
