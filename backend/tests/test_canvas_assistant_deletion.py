"""Canvas deletion through HTTP with durable assistant state."""

import asyncio

import httpx
import pytest

from app.models.canvas_assistant import (
    CanvasAssistantEvent, CanvasAssistantPreview, CanvasAssistantQueuedMessage, CanvasAssistantSession, CanvasAssistantTurn,
)
from app.models.llm import ModelSettings, Provider
from tests.canvas_urls import canvas_params, canvas_url, seed_scene_canvas
from tests.chat_events import canvas_chat_url, wait_for_chat_event
from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # noqa: F401


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['foreign-keys'], indirect=True)
@pytest.mark.parametrize('delete_project', [False, True])
async def test_deleting_canvas_cleans_assistant_state_with_foreign_keys(canvas_client, delete_project):
    if delete_project:
        canvas = (await seed_scene_canvas(canvas_client, '/canvases/p', json={'name': '移除'})).json()['data']
    else:
        canvas = (await canvas_client.post('/canvases', json={'name': '移除'})).json()['data']
    other = (await seed_scene_canvas(canvas_client, '/canvases/other', json={'name': '保留'})).json()['data']
    canvas_id, other_id = canvas['id'], other['id']
    async with canvas_client.canvas_sessions.begin() as db:
        db.add_all([
            CanvasAssistantSession(canvas_id=canvas_id, pending_request={'question': {'text': '待答'}},
                                   pending_checkpoint=b'checkpoint'),
            CanvasAssistantSession(canvas_id=other_id),
        ])
        await db.flush()
        db.add_all([
            CanvasAssistantTurn(canvas_id=canvas_id, request_id='turn', sequence=1,
                                model_id='canvas-text', text='请求', reply='回复'),
            CanvasAssistantEvent(canvas_id=canvas_id, cursor=1, source_id='turn', kind='turn.completed', payload={}),
            CanvasAssistantQueuedMessage(canvas_id=canvas_id, request_id='queued', position=1,
                                         state='queued', request_digest='digest', command={}),
            CanvasAssistantPreview(tenant_id='default', id='owned-preview', canvas_id=canvas_id, project_id='p' if delete_project else None,
                                   source_id='turn', model_id='canvas-text', basis='basis', draft=False, snapshot={}),
            CanvasAssistantPreview(id='other-preview', canvas_id=other_id, project_id='other',
                                   source_id='turn', model_id='canvas-text', basis='basis', draft=False, snapshot={}),
            CanvasAssistantPreview(id='draft-preview', canvas_id='unsaved', project_id=None,
                                   source_id='turn', model_id='canvas-text', basis='basis', draft=True, snapshot={}),
        ])

    if delete_project:
        result = await canvas_client.delete('/projects/p')
    else:
        result = await canvas_client.delete(f'/canvases/{canvas_id}', params={'expected_revision': canvas['revision']})
    assert result.status_code == 200, result.text
    assert (await canvas_client.get(f'/canvases/{other_id}', params={'project_id': 'other'})).status_code == 200
    async with canvas_client.canvas_sessions() as db:
        assert await db.get(CanvasAssistantSession, canvas_id) is None
        assert await db.get(CanvasAssistantTurn, (canvas_id, 'turn')) is None
        assert await db.get(CanvasAssistantEvent, (canvas_id, 1)) is None
        assert await db.get(CanvasAssistantQueuedMessage, (canvas_id, 'queued')) is None
        assert await db.get(CanvasAssistantPreview, 'owned-preview') is None
        assert await db.get(CanvasAssistantSession, other_id) is not None
        assert await db.get(CanvasAssistantPreview, 'other-preview') is not None
        assert await db.get(CanvasAssistantPreview, 'draft-preview') is not None


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['foreign-keys'], indirect=True)
@pytest.mark.parametrize('delete_project', [False, True])
async def test_canvas_deletion_waits_for_the_active_reply(canvas_client, monkeypatch, delete_project):
    if delete_project:
        prefix = '/canvases/p'
        canvas = (await seed_scene_canvas(canvas_client, prefix, json={'name': '场次'})).json()['data']
        url = canvas_url(f"{prefix}/{canvas['id']}")
        deletion, params = '/projects/p', {}
    else:
        canvas = (await canvas_client.post('/canvases', json={'name': '自由画布'})).json()['data']
        deletion = url = f"/canvases/{canvas['id']}"
        params = {'expected_revision': canvas['revision']}

    entered, release = asyncio.Event(), asyncio.Event()
    original = httpx.AsyncClient.send

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await original(client, request, **kwargs)
        entered.set()
        await release.wait()
        return httpx.Response(200, request=request, json={
            'id': 'reply', 'object': 'chat.completion', 'created': 1, 'model': 'canvas-text',
            'choices': [{'index': 0, 'finish_reason': 'stop', 'message': {'role': 'assistant', 'content': '原答复'}}],
        })

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    async with canvas_client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).api_key = 'test-key'
        db.add(ModelSettings(id=1, default_text_model_id='canvas-text'))

    session = canvas_chat_url(url)
    admitted = await canvas_client.post(session + '/turns', json={'request_id': 'live', 'text': '请给我建议'})
    assert admitted.status_code == 202, admitted.text
    try:
        await asyncio.wait_for(entered.wait(), timeout=4)
        refused = await canvas_client.delete(deletion, params=params)
        assert refused.status_code == 409, refused.text
        assert refused.json()['detail']['code'] == 'CANVAS_ASSISTANT_REPLY_ACTIVE'
        assert (await canvas_client.get(url, params=canvas_params(url))).is_success
    finally:
        release.set()
    completed = await wait_for_chat_event(canvas_client, session, 'live', 'turn.completed')
    assert completed['payload']['text'] == '原答复'
    assert (await canvas_client.delete(deletion, params=params)).is_success
