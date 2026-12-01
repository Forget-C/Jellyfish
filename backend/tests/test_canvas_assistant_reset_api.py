"""Canvas assistant reset through the shared interaction session interface."""
import asyncio
import json

import httpx
import pytest

from app.models.llm import ModelSettings, Provider
from tests.canvas_urls import append_canvas_path, canvas_url, seed_scene_canvas
from tests.chat_events import canvas_chat_url, observe_canvas_turn, read_canvas_events, wait_for_chat_event
from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # pylint: disable=unused-import


@pytest.mark.asyncio
@pytest.mark.parametrize('scene_owned', [False, True])
@pytest.mark.parametrize('canvas_client', ['foreign-keys'], indirect=True)
async def test_reset_replaces_the_conversation_in_both_canvas_kinds(canvas_client, monkeypatch, scene_owned):
    prompts = []
    compacting, release_compaction = asyncio.Event(), asyncio.Event()
    summary_calls = 0
    real_send = httpx.AsyncClient.send

    async def respond(client, request, **kwargs):
        nonlocal summary_calls
        if request.url.host != 'example.test':
            return await real_send(client, request, **kwargs)
        body = json.loads(request.content)
        prompts.append(body['messages'])
        text = '新的答复'
        if body['messages'][0]['content'].startswith('压缩较早的对话'):
            summary_calls += 1
            text = '旧摘要'
            if summary_calls > 1:
                compacting.set()
                await release_compaction.wait()
        return httpx.Response(200, request=request, json={
            'id': 'answer', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
            'choices': [{'index': 0, 'finish_reason': 'stop', 'message': {'role': 'assistant', 'content': text}}],
        })

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    async with canvas_client.canvas_sessions.begin() as db:
        provider = await db.get(Provider, 'canvas-provider')
        provider.api_key = 'local-test-key'
        db.add(ModelSettings(id=1, default_text_model_id='canvas-text'))
    if scene_owned:
        canvas = (await seed_scene_canvas(canvas_client, '/canvases/p', json={'name': '分镜画布'})).json()['data']
        path = canvas_url(f"/canvases/p/{canvas['id']}")
    else:
        canvas = (await canvas_client.post('/canvases', json={'name': '自由画布'})).json()['data']
        path = f"/canvases/{canvas['id']}"
    assistant_url = append_canvas_path(path, '/assistant')
    session_url = canvas_chat_url(assistant_url)
    assert (await canvas_client.patch(append_canvas_path(path, '/assistant/model'), json={'model_id': 'canvas-text'})).is_success
    assert (await canvas_client.patch(append_canvas_path(path, '/assistant/approval'), json={'approval_mode': 'automatic'})).is_success
    for index in range(4):
        sent = await observe_canvas_turn(canvas_client, assistant_url, json={'request_id': f'old-{index}', 'text': f'旧对话 {index}'})
        assert sent.receipt.status_code == 202
    assert (await canvas_client.post(session_url + '/compact')).json()['data'] is True
    sent = await observe_canvas_turn(canvas_client, assistant_url, json={'request_id': 'old-4', 'text': '旧对话 4'})
    assert sent.receipt.status_code == 202
    before = (await canvas_client.get(session_url + '/snapshot')).json()['data']

    late_compaction = asyncio.create_task(canvas_client.post(session_url + '/compact'))
    try:
        await asyncio.wait_for(compacting.wait(), timeout=5)
        reset = await canvas_client.post(session_url + '/reset', headers={'X-Conversation-Generation': '0'})
    finally:
        release_compaction.set()
    assert (await asyncio.wait_for(late_compaction, timeout=5)).status_code == 409
    assert reset.is_success, reset.text
    new = reset.json()['data']
    assert new['session_id'] == canvas['id']
    assert new['conversation_generation'] == new['history']['conversation_generation'] == 1
    assert new['cursor'] > before['cursor']
    assert new['history']['turns'] == [] and new['history']['queue'] == []
    assert new['history']['model_id'] is None and new['history']['approval_mode'] == 'manual'
    assert 'reset' in new['capabilities']
    events = await read_canvas_events(canvas_client, assistant_url, after=before['cursor'])
    assert [(event['type'], event['cursor'], event['turn_id']) for event in events] == [('conversation.reset', new['cursor'], None)]
    assert await read_canvas_events(canvas_client, assistant_url) == events
    assert (await canvas_client.get(session_url + '/snapshot')).json()['data'] == new
    assert (await canvas_client.get(path)).json()['data']['revision'] == canvas['revision']

    for headers in ({}, {'X-Conversation-Generation': '0'}):
        stale = await canvas_client.post(session_url + '/turns', headers=headers, json={'request_id': 'old-0', 'text': '旧对话 0'})
        assert stale.status_code == 409
    stale_reset = await canvas_client.post(session_url + '/reset', headers={'X-Conversation-Generation': '0'})
    assert stale_reset.status_code == 409
    retired_approval = await canvas_client.post(session_url + '/proposals/old-0',
        params={'project_id': 'p'} if scene_owned else {}, headers={'X-Conversation-Generation': '0'},
        json={'action': 'approve', 'expected_revision': canvas['revision']})
    assert retired_approval.status_code == 409, retired_approval.text

    next_turn = await canvas_client.post(session_url + '/turns', headers={'X-Conversation-Generation': '1'},
                                        json={'request_id': 'fresh', 'text': '重置后第一轮'})
    assert next_turn.status_code == 202, next_turn.text
    terminal = await wait_for_chat_event(canvas_client, session_url, 'fresh', 'turn.completed', after=new['cursor'])
    assert terminal['payload']['text'] == '新的答复'
    assert [item['content'] for item in prompts[-1] if item['role'] == 'user'] == ['重置后第一轮']
    assert [item['type'] for item in await read_canvas_events(canvas_client, assistant_url)] == [
        'conversation.reset', 'turn.accepted', 'turn.completed',
    ]


@pytest.mark.asyncio
async def test_canvas_reset_waits_for_the_active_reply_and_discards_late_provider_result(canvas_client, monkeypatch):
    canvas = (await canvas_client.post('/canvases', json={'name': '正在回复的画布'})).json()['data']
    session = canvas_chat_url(f"/canvases/{canvas['id']}")
    entered, release = asyncio.Event(), asyncio.Event()
    real_send = httpx.AsyncClient.send

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await real_send(client, request, **kwargs)
        entered.set()
        await release.wait()
        return httpx.Response(200, request=request, json={
            'id': 'reply', 'object': 'chat.completion', 'created': 1, 'model': 'canvas-text',
            'choices': [{'index': 0, 'finish_reason': 'stop', 'message': {'role': 'assistant', 'content': '迟到的答复'}}],
        })

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    async with canvas_client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).api_key = 'local-test-key'
        db.add(ModelSettings(id=1, default_text_model_id='canvas-text'))
    admitted = await canvas_client.post(session + '/turns', json={'request_id': 'live', 'text': '正在执行的回复'})
    assert admitted.status_code == 202, admitted.text
    try:
        await asyncio.wait_for(entered.wait(), timeout=4)
        refused = await canvas_client.post(session + '/reset')
        assert refused.status_code == 409, refused.text
        assert refused.json()['detail']['code'] == 'CANVAS_ASSISTANT_REPLY_ACTIVE'
        stopped = await canvas_client.post(session + '/turns/live/stop/snapshot')
        assert stopped.is_success, stopped.text
        new = await canvas_client.post(session + '/reset')
        assert new.is_success, new.text
    finally:
        release.set()
    snapshot = (await canvas_client.get(session + '/snapshot')).json()['data']
    assert snapshot == new.json()['data']
    assert snapshot['history']['turns'] == []
