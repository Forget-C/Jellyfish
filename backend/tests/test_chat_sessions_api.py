"""Unified chat transport contract over the production router."""
from datetime import datetime, timedelta
import json

import httpx
import pytest
from sqlalchemy import event

from app.models.canvas_assistant import CanvasAssistantEvent, CanvasAssistantSession, CanvasAssistantTurn
from app.models.llm import ModelSettings, Provider
from tests.chat_events import wait_for_chat_event
from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # pylint: disable=unused-import


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('turn_count', [5, 25])
async def test_canvas_snapshot_reads_archived_events_in_one_query(canvas_client, turn_count):
    base = '/api/v1/studio'
    created = await canvas_client.post(base + '/generation-canvases', json={'name': '已归档交互轮次'})
    assert created.is_success, created.text
    canvas_id = created.json()['data']['id']
    first, last = 'turn-1', f'turn-{turn_count}'
    cards = [{'canvas_id': canvas_id, 'card_id': card_id, 'name': name}
             for card_id, name in [('notes', '初次读卡时的名称'), ('shot', '镜头'), ('other', '末轮卡片')]]
    started_at = datetime(2026, 1, 1)
    call = {'id': 'read', 'name': 'read_canvas'}
    skill = {'name': '画布规划', 'started_at': '2026-01-01T00:00:00Z', 'duration_ms': 14}
    records = [
        (first, 'tool.started', {'progress': {'tool_call': {**call, 'state': 'started'}}}),
        (last, 'canvas.cards_read', {'cards': [cards[2]]}),
        (first, 'canvas.cards_read', {'cards': [cards[0]]}),
        (first, 'skill.failed', {**skill, 'id': 'first-load', 'state': 'failed'}),
        (first, 'turn.archived', {'error_code': 'ASSISTANT_MODEL_FAILED'}),
        (first, 'tool.completed', {'progress': {'tool_call': {**call, 'state': 'completed'}}}),
        (first, 'skill.completed', {**skill, 'id': 'second-load', 'state': 'completed'}),
        (first, 'canvas.cards_read', {'cards': [cards[1]]}),
    ]
    async with canvas_client.canvas_sessions.begin() as db:
        db.add(CanvasAssistantSession(canvas_id=canvas_id, sequence=turn_count, event_cursor=len(records)))
        await db.flush()
        db.add_all(CanvasAssistantTurn(canvas_id=canvas_id, request_id=f'turn-{sequence}', sequence=sequence,
                                       model_id='canvas-text', text='查看画布', reply='已归档')
                   for sequence in range(1, turn_count + 1))
        db.add_all(CanvasAssistantEvent(canvas_id=canvas_id, cursor=cursor, source_id=source_id, kind=kind,
                                        payload=payload, created_at=started_at + timedelta(seconds=cursor - 1))
                   for cursor, (source_id, kind, payload) in enumerate(records, 1))
    event_selects = []

    def record_select(_connection, _cursor, statement, _parameters, _context, _executemany):
        if statement.lstrip().upper().startswith('SELECT') and CanvasAssistantEvent.__tablename__ in statement:
            event_selects.append(statement)

    engine = canvas_client.canvas_sessions.kw['bind'].sync_engine
    event.listen(engine, 'before_cursor_execute', record_select)
    try:
        response = await canvas_client.get(f'{base}/chat/sessions/canvas/{canvas_id}/snapshot')
    finally:
        event.remove(engine, 'before_cursor_execute', record_select)
    assert response.status_code == 200, response.text
    snapshot = response.json()['data']
    turns = snapshot['history']['turns']
    assert snapshot['cursor'] == len(records)
    assert [turn['sequence'] for turn in turns] == list(range(1, turn_count + 1))
    assert turns[0]['tool_calls'] == [
        {**call, 'state': 'completed', 'started_at': '2026-01-01T00:00:00Z', 'duration_ms': 5000}]
    assert turns[0]['read_cards'] == cards[:2]
    assert turns[-1]['read_cards'] == cards[2:]
    assert [(load['id'], load['state']) for load in turns[0]['skill_loads']] == [
        ('first-load', 'failed'), ('second-load', 'completed')]
    assert turns[0]['error_code'] == 'ASSISTANT_MODEL_FAILED'
    assert len(event_selects) == 1


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_canvas_snapshot_projects_history_at_its_committed_cursor(canvas_client, monkeypatch):
    import asyncio
    from sqlalchemy.ext.asyncio import AsyncSession

    async with canvas_client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).api_key = 'local'
        db.add(ModelSettings(id=1, default_text_model_id='canvas-text'))

    provider_ready, release_provider = asyncio.Event(), asyncio.Event()
    snapshot_read, project_history = asyncio.Event(), asyncio.Event()
    send = httpx.AsyncClient.send
    read = AsyncSession.get
    reading = None

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await send(client, request, **kwargs)
        provider_ready.set()
        await release_provider.wait()
        return httpx.Response(200, request=request, json={'choices': [{
            'index': 0, 'finish_reason': 'stop', 'message': {'role': 'assistant', 'content': '竞态中的回复'},
        }]})

    async def read_session(session, entity, identity, **kwargs):
        result = await read(session, entity, identity, **kwargs)
        if entity is CanvasAssistantSession and asyncio.current_task() is reading and not snapshot_read.is_set():
            snapshot_read.set()
            await project_history.wait()
        return result

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    monkeypatch.setattr(AsyncSession, 'get', read_session)
    base = '/api/v1/studio'
    created = await canvas_client.post(base + '/generation-canvases', json={'name': '快照一致性'})
    url = f"{base}/chat/sessions/canvas/{created.json()['data']['id']}"
    receipt = await canvas_client.post(url + '/turns', json={'request_id': 'first', 'text': '你好'})
    assert receipt.status_code == 202, receipt.text
    await asyncio.wait_for(provider_ready.wait(), 5)
    reading = asyncio.create_task(canvas_client.get(url + '/snapshot'))
    try:
        await asyncio.wait_for(snapshot_read.wait(), 5)
        release_provider.set()
        completed = await wait_for_chat_event(canvas_client, url, 'first', 'turn.completed')
    finally:
        project_history.set()
        release_provider.set()

    snapshot = (await asyncio.wait_for(reading, 5)).json()['data']
    assert snapshot['history']['turns'][0]['reply'] == '竞态中的回复'
    assert snapshot['cursor'] == completed['cursor']
    assert not (await canvas_client.get(url + '/events',
        params={'after': snapshot['cursor'], 'follow': False})).text


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize(('kind', 'history_field'), [
    ('canvas', 'turns'),
    ('chat', 'messages'),
    ('text', 'messages'),
    ('image', 'messages'),
    ('video', 'messages'),
])
async def test_public_snapshots_bind_each_session_kind(canvas_client, kind, history_field):
    base = '/api/v1/studio'
    if kind == 'canvas':
        created = await canvas_client.post(base + '/generation-canvases', json={'name': '统一交互会话'})
    else:
        created = await canvas_client.post(base + '/experiment-sessions', json={'lab_type': kind})
    assert created.is_success, created.text
    session_id = created.json()['data']['id']
    sessions = base + '/chat/sessions'
    bound = await canvas_client.get(f'{sessions}/{kind}/{session_id}/snapshot')
    assert bound.status_code == 200, bound.text
    snapshot = bound.json()['data']
    assert (snapshot['kind'], snapshot['session_id'], snapshot['cursor']) == (kind, session_id, 0)
    assert {'snapshot', 'send', 'events'}.issubset(snapshot['capabilities'])
    assert snapshot['history'][history_field] == []

    other_kind = 'chat' if kind != 'chat' else 'text'
    wrong = f'{sessions}/{other_kind}/{session_id}'
    assert (await canvas_client.get(wrong + '/snapshot')).status_code == 404
    assert (await canvas_client.get(wrong + '/events', params={'follow': False})).status_code == 404
    assert (await canvas_client.post(wrong + '/turns', json={})).status_code == 404


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_typed_lab_session_snapshot_bridges_admission_and_event_subscription(canvas_client, monkeypatch):
    import asyncio
    from app.models.llm import Model

    async with canvas_client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).api_key = 'local'
        (await db.get(Model, 'canvas-text')).capability_profile = {
            'native_streaming': {'declaration': 'unsupported'},
        }
        db.add(ModelSettings(id=1, default_text_model_id='canvas-text'))

    release = asyncio.Event()
    original = httpx.AsyncClient.send

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await original(client, request, **kwargs)
        await release.wait()
        return httpx.Response(200, request=request, json={'choices': [{
            'index': 0, 'finish_reason': 'stop',
            'message': {'role': 'assistant', 'content': '正在恢复的聊天'},
        }]})

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    base = '/api/v1/studio'
    created = await canvas_client.post(base + '/experiment-sessions', json={'lab_type': 'chat'})
    sid = created.json()['data']['id']
    session_base = f'{base}/chat/sessions'
    url = f'{session_base}/chat/{sid}'
    wrong = f'{session_base}/text/{sid}'
    command = {'request_id': 'first', 'text': '你好'}
    assert (await canvas_client.get(wrong + '/snapshot')).status_code == 404
    assert (await canvas_client.get(wrong + '/events', params={'follow': False})).status_code == 404
    assert (await canvas_client.post(wrong + '/turns', json=command)).status_code == 404
    try:
        sent = await asyncio.wait_for(canvas_client.post(url + '/turns', json=command), 5)
        assert sent.status_code == 202, sent.text
        receipt = sent.json()['data']
        assert (receipt['session_id'], receipt['turn_id']) == (sid, 'first')
        response = await canvas_client.get(url + '/snapshot')
        assert response.status_code == 200, response.text
        snapshot = response.json()['data']
        assert (snapshot['kind'], snapshot['session_id']) == ('chat', sid)
        assert snapshot['cursor'] > receipt['cursor']
        assert snapshot['history']['active_turn'] == 'first'
        assert snapshot['history']['models']['text'] == 'canvas-text'
        assert snapshot['history']['messages'][0]['content'] == '你好'
    finally:
        release.set()

    await wait_for_chat_event(canvas_client, url, 'first', 'turn.completed')
    params = {'follow': False, 'after': snapshot['cursor']}
    stream = await canvas_client.get(url + '/events', params=params)
    assert (await canvas_client.post(url + '/turns', json=command)).json() == sent.json()
    assert 'event: turn.accepted' not in stream.text
    assert 'event: turn.completed' in stream.text
    recovered = (await canvas_client.get(url + '/snapshot')).json()['data']
    assert recovered['history']['messages'][-1]['content'] == '正在恢复的聊天'
    assert recovered['history']['active_turn'] is None


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_session_events_can_open_with_one_database_connection(canvas_client, monkeypatch):
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    from app.dependencies import get_db
    from app.main import app

    created = await canvas_client.post('/api/v1/studio/experiment-sessions', json={'lab_type': 'chat'})
    session_id = created.json()['data']['id']
    engine = create_async_engine(canvas_client.canvas_sessions.kw['bind'].url,
                                 pool_size=1, max_overflow=0, pool_timeout=1)
    sessions = async_sessionmaker(engine)

    async def database():
        async with sessions() as db:
            yield db

    try:
        with monkeypatch.context() as patch:
            patch.setitem(app.dependency_overrides, get_db, database)
            response = await canvas_client.get(f'/api/v1/studio/chat/sessions/chat/{session_id}/events',
                                               params={'follow': False})
        assert response.status_code == 200 and response.text == ''
    finally:
        await engine.dispose()


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_canvas_turn_can_be_replayed_through_session_events(canvas_client, monkeypatch):
    async with canvas_client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).api_key = 'local'
        db.add(ModelSettings(id=1, default_text_model_id='canvas-text'))
    calls = []
    send = httpx.AsyncClient.send

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await send(client, request, **kwargs)
        calls.append(request)
        return httpx.Response(200, request=request, json={
            'id': 'chat', 'choices': [{'index': 0, 'finish_reason': 'stop',
                                      'message': {'role': 'assistant', 'content': '雨夜街景'}}]})

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    base = '/api/v1/studio'
    canvas = (await canvas_client.post(base + '/generation-canvases', json={'name': '新画布'})).json()['data']
    canvas_url = f"{base}/chat/sessions/canvas/{canvas['id']}"
    url = canvas_url
    snapshot = await canvas_client.get(url + '/snapshot')
    assert snapshot.status_code == 200
    assert snapshot.json()['data']['kind'] == 'canvas'
    assert snapshot.json()['data']['history']['turns'] == []
    command = {'request_id': 'test-turn', 'text': '请回答'}
    result = await canvas_client.post(url + '/turns', json=command)
    receipt = result.json()['data']
    assert (receipt['session_id'], receipt['turn_id']) == (canvas['id'], command['request_id'])
    assert set(receipt) == {'session_id', 'turn_id', 'cursor'}
    await wait_for_chat_event(canvas_client, url, command['request_id'], 'turn.completed')
    assert (await canvas_client.post(url + '/turns', json=command)).json()['data'] == result.json()['data']
    params = {'follow': False, 'after': receipt['cursor']}
    stream = await canvas_client.get(url + '/events', params=params)
    assert stream.headers['content-type'].startswith('text/event-stream')
    events = [json.loads(line[6:]) for line in stream.text.splitlines() if line.startswith('data: ')]
    assert events[0]['type'] == 'turn.accepted'
    assert events[0]['category'] == 'turn' and events[-1]['detail']['reply'] == '雨夜街景'
    assert events[-1]['type'] == 'turn.completed'
    assert events[-1]['payload'] == {'text': '雨夜街景', 'error': None, 'reason': None}
    assert all(event['turn_id'] == 'test-turn' for event in events)
    assert len(calls) == 1
    replay = await canvas_client.get(url + '/events', params={'follow': 'false'}, headers={'Last-Event-ID': str(events[-2]['cursor'])})
    assert [json.loads(line[6:]) for line in replay.text.splitlines() if line.startswith('data: ')] == events[-1:]

    stopped = await canvas_client.post(url + '/turns/test-turn/stop/snapshot')
    assert stopped.status_code == 200, stopped.text
    history = stopped.json()['data']
    assert history['cursor'] > events[-1]['cursor']
    assert history['pending_request'] is None
    assert history['turns'][0]['stopped'] is True
    assert (await canvas_client.get(url + '/snapshot')).json()['data']['history'] == history


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('valid', [True, False])
async def test_read_card_tool_is_identified_before_reply(canvas_client, monkeypatch, valid):
    import asyncio

    provider_ready, release_provider = asyncio.Event(), asyncio.Event()
    async with canvas_client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).api_key = 'local'
        from app.models.llm import Model
        model = await db.get(Model, 'canvas-text')
        model.capability_profile = {'tool_calling': {'declaration': 'supported'},
                                    'native_streaming': {'declaration': 'unsupported'}}
        db.add(ModelSettings(id=1, default_text_model_id=model.id))
    send = httpx.AsyncClient.send

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await send(client, request, **kwargs)
        payload = json.loads(request.content)
        assert not payload.get('stream')
        results = [item for item in payload['messages'] if item['role'] == 'tool']
        calls = [('read-note', '{"offset": 0, "limit": 1}'), ('read-again', '{"offset": 0, "limit": 1}'),
                 ('read-next', '{"offset": 1, "limit": 1}')] if valid else [('read-note', '{"offset": -1}')]
        complete = len(results) == len(calls)
        if complete:
            assert [result['tool_call_id'] for result in results] == [call[0] for call in calls]
            if valid:
                assert '实际卡片文字' in results[0]['content']
                assert '第二张卡片' in results[-1]['content']
            provider_ready.set()
            await release_provider.wait()
            message = {'role': 'assistant', 'content': '已读取实际卡片文字'}
        else:
            call_id, arguments = calls[len(results)]
            message = {'role': 'assistant', 'tool_calls': [{'id': call_id, 'type': 'function',
                       'function': {'name': 'read_canvas', 'arguments': arguments}}]}
        return httpx.Response(200, request=request, json={'id': 'model-reply', 'choices': [{
            'index': 0, 'finish_reason': 'stop' if complete else 'tool_calls', 'message': message}]})

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    base = '/api/v1/studio'
    canvas = (await canvas_client.post(base + '/generation-canvases', json={'name': '画布'})).json()['data']
    url = f"{base}/chat/sessions/canvas/{canvas['id']}"
    draft = dict(canvas['document'], cards=[
        {'id': 'note', 'type': 'content.text', 'text': '实际卡片文字'},
        {'id': 'next', 'type': 'content.text', 'text': '第二张卡片'},
        {'id': 'unread', 'type': 'content.text', 'text': '从未读取的内容'},
    ], display_titles={'card:note': '自定义卡片名', 'card:next': '自定义卡片名'})
    expected_cards = [{'canvas_id': canvas['id'], 'card_id': card_id, 'name': '自定义卡片名'}
                      for card_id in ('note', 'next')] if valid else []
    body = {'request_id': 'read-card', 'text': '读一下这张卡', 'stream_reply': True,
            'context': {'draft': draft, 'revision': canvas['revision'], 'scope': 'selection', 'card_ids': ['note', 'next', 'unread']}}
    response = await canvas_client.post(url + '/turns', json=body)
    assert response.status_code == 202, response.text
    try:
        await asyncio.wait_for(provider_ready.wait(), timeout=5)
        active = (await canvas_client.get(url + '/snapshot')).json()['data']['history']['pending_progress']
        active_tool = active['tool_calls'][0]
        assert active.get('read_cards', []) == expected_cards
        assert active_tool['id'] == 'read-note'
        assert active_tool['state'] == ('completed' if valid else 'failed')
        assert active_tool['duration_ms'] >= 0
    finally:
        release_provider.set()
    await wait_for_chat_event(canvas_client, url, body['request_id'], 'turn.completed')
    stream = await canvas_client.get(url + '/events', params={'follow': 'false'})
    events = [json.loads(line[6:]) for line in stream.text.splitlines() if line.startswith('data: ')]
    tool_events = [e for e in events if e['type'].startswith('tool.')]
    expected_calls = ('read-note', 'read-again', 'read-next') if valid else ('read-note',)
    assert [(e['type'], e['payload']['tool_call_id']) for e in tool_events] == [
        (phase, call) for call in expected_calls for phase in ('tool.started', 'tool.completed' if valid else 'tool.failed')]
    assert tool_events[-1]['cursor'] < events[-1]['cursor']
    for event in tool_events:
        assert event['detail'] is None
        assert 'parameters' not in event['payload']
        assert event['payload']['started_at']
    assert tool_events[1]['payload']['duration_ms'] >= 0
    snapshot = (await canvas_client.get(url + '/snapshot')).json()['data']['history']
    tool = snapshot['turns'][0]['tool_calls'][0]
    assert (tool['id'], tool['name'], tool['state']) == ('read-note', 'read_canvas', 'completed' if valid else 'failed')
    assert tool['started_at'] == tool_events[0]['payload']['started_at']
    assert tool['duration_ms'] == tool_events[1]['payload']['duration_ms']
    assert 'parameters' not in tool
    assert snapshot['turns'][0]['model_id'] == 'canvas-text'
    read_events = [event['detail'] for event in events if event['type'] == 'canvas.cards_read']
    assert read_events == [{'cards': [card]} for card in expected_cards]
    assert snapshot['turns'][0].get('read_cards', []) == expected_cards


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_first_save_uses_the_same_chat_session(canvas_client, monkeypatch):
    from uuid import uuid4

    async with canvas_client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).api_key = 'local'
        db.add(ModelSettings(id=1, default_text_model_id='canvas-text'))
    original = httpx.AsyncClient.send

    async def reply(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await original(client, request, **kwargs)
        return httpx.Response(200, request=request, json={'choices': [{'index': 0, 'finish_reason': 'stop',
                             'message': {'role': 'assistant', 'content': 'saved canvas reply'}}]})

    monkeypatch.setattr(httpx.AsyncClient, 'send', reply)
    canvas_id = str(uuid4())
    base = '/api/v1/studio'
    url = f'{base}/chat/sessions/canvas/{canvas_id}'
    draft_url = f'{base}/generation-canvases/drafts/{canvas_id}'
    command = {'request_id': 'first-turn', 'text': 'hello'}
    assert (await canvas_client.post(url + '/turns', json=command)).status_code == 404
    document = (await canvas_client.get(draft_url)).json()['data']['document']
    saved = await canvas_client.put(draft_url, json={
        'request_id': 'save', 'expected_revision': 0, 'document': document, 'start_assistant': True,
    })
    assert saved.is_success, saved.text
    accepted = await canvas_client.post(url + '/turns', json=command)
    assert accepted.status_code == 202, accepted.text
    event = await wait_for_chat_event(canvas_client, url, 'first-turn', 'turn.completed')
    assert event['payload']['text'] == 'saved canvas reply'
    history = await canvas_client.get(url + '/snapshot')
    assert history.json()['data']['history']['turns'][0]['request_id'] == 'first-turn'


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_session_type_controls_dispatch_even_for_a_valid_foreign_command(canvas_client):
    base = '/api/v1/studio'
    created = await canvas_client.post(base + '/experiment-sessions', json={'lab_type': 'image'})
    session_id = created.json()['data']['id']
    url = f'{base}/chat/sessions/image/{session_id}'
    rejected = await canvas_client.post(url + '/turns', headers={'Idempotency-Key': 'foreign-kind'}, json={
        'execution_prompt': 'test', 'operation_input': {'kind': 'video_generation', 'seconds': 5, 'ratio': '16:9'},
    })
    assert rejected.status_code == 422
    assert rejected.json()['message'] == 'operation_input_invalid'
    stream = await canvas_client.get(url + '/events?follow=false')
    assert stream.status_code == 200 and not stream.text


def test_bound_chat_routes_are_the_public_receipt_and_event_contracts():
    from app.main import app

    paths = app.openapi()['paths']
    sessions = '/api/v1/studio/chat/sessions/'
    scope = '{kind}/{session_id}'
    stream = paths[sessions + scope + '/events']['get']['responses']['200']['content']['text/event-stream']
    assert stream['itemSchema']['properties']['data']['contentSchema'] == {'$ref': '#/components/schemas/ChatEvent'}
    responses = paths[sessions + scope + '/turns']['post']['responses']
    assert responses['202']['content']['application/json']['schema']['$ref'].endswith('/ApiResponse_ChatTurnReceipt_')
    for suffix in ('turns', 'events', 'turns/{turn_id}/answer'):
        assert sessions + '{session_id}/' + suffix not in paths


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_retired_chat_routes_cannot_execute_or_subscribe(canvas_client):
    base = '/api/v1/studio'
    sid = 'a00e6fca-316f-4625-80c7-e2824ff2137d'
    for path in (
        f'/generation-canvases/drafts/{sid}/assistant',
        f'/generation-canvases/{sid}/assistant',
        f'/generation-canvases/{sid}/assistant/turns/turn/answer',
        *(f'/labs/text/sessions/{sid}/{action}' for action in ('execute', 'tasks', 'stream')),
        *(f'/generation-tasks/labs/{mode}/sessions/{sid}/tasks' for mode in ('image', 'video')),
    ):
        result = await canvas_client.post(base + path, json={})
        assert result.status_code in (404, 405), path
    obsolete_lab_answer = await canvas_client.post(f'{base}/chat/sessions/lab/{sid}/turns/turn/answer', json={})
    assert obsolete_lab_answer.status_code == 422
    canvas = await canvas_client.post(base + '/generation-canvases', json={'name': '旧事件路由验证'})
    assert canvas.is_success
    canvas_id = canvas.json()['data']['id']
    events = await canvas_client.get(f'{base}/generation-canvases/{canvas_id}/assistant/events')
    assert events.status_code == 404

    image = (await canvas_client.post(base + '/experiment-sessions', json={'lab_type': 'image'})).json()['data']['id']
    lab = (await canvas_client.post(base + '/experiment-sessions', json={'lab_type': 'chat'})).json()['data']['id']
    text = (await canvas_client.post(base + '/experiment-sessions', json={'lab_type': 'text'})).json()['data']['id']
    retired_reads = (
        f'/chat/sessions/{canvas_id}/events?follow=false',
        f'/chat/sessions/canvas/{canvas_id}',
        f'/chat/sessions/lab/{lab}',
        f'/chat/sessions/text/{text}',
        f'/chat/sessions/media/{image}',
        f'/generation-canvases/{canvas_id}/assistant',
        f'/experiment-sessions/{image}/messages',
        f'/experiment-sessions/{image}/interaction/requests/prior-command',
    )
    for path in retired_reads:
        assert (await canvas_client.get(base + path)).status_code in (404, 405), path
    retired_writes = (
        (f'/chat/sessions/{canvas_id}/turns', {'request_id': 'ordinary-turn', 'text': '你好'}),
        (f'/chat/sessions/{canvas_id}/turns/ordinary-turn/answer', {'question_id': 'question', 'answer': '回答'}),
        (f'/chat/sessions/canvas/{canvas_id}/turns/ordinary-turn/stop', {}),
        (f'/generation-canvases/{canvas_id}/assistant/turns/ordinary-turn/stop', {}),
        (f'/generation-canvases/{canvas_id}/assistant/proposals/preview', {}),
        (f'/generation-canvases/{canvas_id}/assistant/layout/preview', {}),
        (f'/generation-canvases/{canvas_id}/assistant/generations/preview/approval', {}),
    )
    for path, body in retired_writes:
        assert (await canvas_client.post(base + path, json=body)).status_code in (404, 405), path


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_canvas_model_receives_active_execution_budget(canvas_client, monkeypatch):
    async with canvas_client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).api_key = 'local'
        db.add(ModelSettings(id=1, default_text_model_id='canvas-text'))

    send = httpx.AsyncClient.send
    requests = []

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await send(client, request, **kwargs)
        requests.append(json.loads(request.content)['messages'])
        return httpx.Response(200, request=request, json={'choices': [{
            'index': 0, 'finish_reason': 'stop',
            'message': {'role': 'assistant', 'content': '设计成果'},
        }]})

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    base = '/api/v1/studio'
    created = await canvas_client.post(base + '/generation-canvases', json={'name': '执行预算'})
    url = f"{base}/chat/sessions/canvas/{created.json()['data']['id']}"
    receipt = await canvas_client.post(url + '/turns', json={'request_id': 'with-budget', 'text': '你好'})
    assert receipt.status_code == 202, receipt.text
    await wait_for_chat_event(canvas_client, url, 'with-budget', 'turn.completed')
    context = json.dumps(requests[0], ensure_ascii=False)
    assert all(text in context for text in ('执行预算', '上限 300 秒', '已用', '剩余'))


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_slow_canvas_turn_keeps_its_lease_and_can_be_stopped(canvas_client, monkeypatch):
    import asyncio
    from datetime import datetime, timedelta
    from app.services.generation_canvas import assistant, assistant_checkpoint, assistant_execution

    anchor = datetime(2026, 11, 29)
    elapsed = 0

    def clock():
        return anchor + timedelta(seconds=elapsed)

    monkeypatch.setattr(assistant, 'assistant_lease_now', clock)
    monkeypatch.setattr(assistant_checkpoint, 'assistant_lease_now', clock)
    monkeypatch.setattr(assistant_execution, 'assistant_lease_now', clock)
    monkeypatch.setattr(assistant_checkpoint, 'LEASE_HEARTBEAT_SECONDS', .01)
    async with canvas_client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).api_key = 'local'
        db.add(ModelSettings(id=1, default_text_model_id='canvas-text'))

    requests = []
    ready, released, cancelled = asyncio.Event(), asyncio.Event(), asyncio.Event()
    send = httpx.AsyncClient.send

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await send(client, request, **kwargs)
        requests.append(request)
        ready.set()
        try:
            await released.wait()
        except asyncio.CancelledError:
            cancelled.set()
            raise
        return httpx.Response(200, request=request, json={'choices': [{
            'index': 0, 'finish_reason': 'stop',
            'message': {'role': 'assistant', 'content': '设计成果'},
        }]})

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    base = '/api/v1/studio'
    created = await canvas_client.post(base + '/generation-canvases', json={'name': '长轮次续租'})
    url = f"{base}/chat/sessions/canvas/{created.json()['data']['id']}"
    existing = asyncio.all_tasks()
    receipt = await canvas_client.post(url + '/turns', json={'request_id': 'slow', 'text': '你好'})
    assert receipt.status_code == 202, receipt.text
    try:
        await asyncio.wait_for(ready.wait(), 3)
        elapsed = 110
        for _ in range(10):
            await asyncio.sleep(.02)
        elapsed = 135
        snapshot = (await canvas_client.get(url + '/snapshot')).json()['data']['history']
        assert snapshot['pending_progress']['streaming'] is True
        assert snapshot['pending_progress']['execution_budget'] == {
            'limit_seconds': 300, 'used_seconds': 135, 'remaining_seconds': 165, 'running': True,
        }
        replay = await canvas_client.post(url + '/turns', json={'request_id': 'slow', 'text': '你好'})
        assert replay.json() == receipt.json()
        blocked = await canvas_client.post(url + '/turns', json={'request_id': 'competing', 'text': '你好'})
        assert blocked.status_code == 409, blocked.text
        stopped = await canvas_client.post(url + '/turns/slow/stop/snapshot')
        assert stopped.status_code == 200, stopped.text
        assert stopped.json()['data']['turns'][0]['stopped'] is True
        await asyncio.wait_for(cancelled.wait(), 3)
        assert len(requests) == 1
    finally:
        released.set()
        # HTTP 中断先于后台会话和续租事务释放，避免事件循环关闭时再次取消清理。
        if closing := asyncio.all_tasks() - existing:
            _, pending = await asyncio.wait(closing, timeout=3)
            assert not pending


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('preview_mode,finish_at', [('edit', 300), ('layout', 300), ('edit', 299)])
async def test_canvas_deadline_keeps_design_and_valid_preview(canvas_client, monkeypatch, preview_mode, finish_at):
    from app.models.llm import Model
    from app.services.chat import execution_budget

    elapsed = 0
    monkeypatch.setattr(execution_budget, 'monotonic', lambda: elapsed)
    async with canvas_client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).api_key = 'local'
        model = await db.get(Model, 'canvas-text')
        model.capability_profile = {'tool_calling': {'declaration': 'supported'},
                                    'native_streaming': {'declaration': 'unsupported'}}
        db.add(ModelSettings(id=1, default_text_model_id=model.id))

    send = httpx.AsyncClient.send
    requests = []
    design = '设计成果，使用侧面构图。'

    async def respond(client, request, **kwargs):
        nonlocal elapsed
        if request.url.host != 'example.test':
            return await send(client, request, **kwargs)
        payload = json.loads(request.content)
        requests.append(json.dumps(payload['messages'], ensure_ascii=False))
        completed = [item['tool_call_id'] for item in payload['messages'] if item['role'] == 'tool']
        if 'preview' in completed:
            elapsed = finish_at
            message = {'role': 'assistant', 'content': '最终正文'}
            finish = 'stop'
        else:
            elapsed = 10 if 'read' not in completed else 250
            identifier, name, arguments = ('read', 'read_canvas', {}) if 'read' not in completed else (
                'preview', 'preview_canvas_changes', {'groups': [{'title': '镜头', 'changes': [{
                    'kind': 'add_card', 'reference': 'notes', 'card': {'kind': 'add_text_card', 'text': '侧面构图'},
                }]}]})
            if identifier == 'preview' and preview_mode == 'layout':
                name = 'preview_canvas_layout'
                arguments = {'card_ids': ['positioned'], 'placement': {
                    'kind': 'move', 'positions': {'positioned': {'x': 250, 'y': 90}},
                }}
            message = {'role': 'assistant', 'content': design if identifier == 'preview' else None, 'tool_calls': [{
                'id': identifier, 'type': 'function', 'function': {'name': name, 'arguments': json.dumps(arguments)},
            }]}
            finish = 'tool_calls'
        return httpx.Response(200, request=request, json={'id': 'model-reply', 'choices': [{
            'index': 0, 'finish_reason': finish, 'message': message,
        }]})

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    base = '/api/v1/studio'
    canvas = (await canvas_client.post(base + '/generation-canvases', json={'name': '预算到期'})).json()['data']
    if preview_mode == 'layout':
        draft = {**canvas['document'], 'cards': [{'id': 'positioned', 'type': 'content.text', 'text': '说明'}]}
        saved = await canvas_client.put(f"{base}/generation-canvases/{canvas['id']}", json={
            'request_id': 'seed', 'expected_revision': canvas['revision'], 'document': draft,
        })
        assert saved.is_success, saved.text
        canvas = (await canvas_client.get(f"{base}/generation-canvases/{canvas['id']}")).json()['data']
    url = f"{base}/chat/sessions/canvas/{canvas['id']}"
    context = {'draft': canvas['document'], 'revision': canvas['revision'], 'scope': 'canvas', 'card_ids': []}
    if preview_mode == 'layout':
        context['layout_positions'] = {'positioned': {'x': 110, 'y': 90}}
    response = await canvas_client.post(url + '/turns', json={
        'request_id': 'deadline', 'text': '把画布卡片移到右边' if preview_mode == 'layout' else '在画布新增一张镜头文本卡',
        'stream_reply': True, 'context': context,
    })
    assert response.status_code == 202, response.text
    terminal = await wait_for_chat_event(canvas_client, url, 'deadline', 'turn.completed')
    assert '剩余 50 秒' in requests[-1]
    history = (await canvas_client.get(url + '/snapshot')).json()['data']['history']
    turn = history['turns'][0]
    if finish_at == 300:
        assert design in turn['reply']
        assert '超时' in turn['reply']
        assert '最终正文' not in turn['reply']
    else:
        assert '最终正文' in turn['reply']
    assert len(requests) == 3
    for result in (terminal['detail'], turn):
        assert result.get('error_code') == ('ASSISTANT_MODEL_TIMEOUT' if finish_at == 300 else None)
        assert result['progress']['execution_budget'] == {
            'limit_seconds': 300, 'used_seconds': finish_at, 'remaining_seconds': 0 if finish_at == 300 else 1, 'running': False,
        }
    if preview_mode == 'layout':
        assert turn['layout']['placement']['positions']['positioned']['x'] == 250
    else:
        assert turn.get('preview') or turn.get('proposal')
