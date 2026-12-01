"""Manual compaction through the shared interaction session interface."""
import asyncio
import json

import httpx
import pytest

from app.models.llm import Model, ModelSettings, Provider
from tests.canvas_urls import append_canvas_path, canvas_url, seed_scene_canvas
from tests.chat_events import canvas_chat_url, observe_canvas_turn, read_canvas_chat_snapshot
from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # pylint: disable=unused-import


@pytest.mark.asyncio
@pytest.mark.parametrize('scene_owned', [False, True])
async def test_compaction_preserves_visible_history_and_the_three_latest_complete_turns(canvas_client, monkeypatch, scene_owned):
    requests = []
    compacting = False
    real_send = httpx.AsyncClient.send

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await real_send(client, request, **kwargs)
        body = json.loads(request.content)
        requests.append(body)
        reply = '旧镜头约束摘要' if compacting else f"答复 {body['messages'][-1]['content']}"
        return httpx.Response(200, request=request, json={
            'id': 'answer', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
            'choices': [{'index': 0, 'finish_reason': 'stop', 'message': {'role': 'assistant', 'content': reply}}],
        })

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    async with canvas_client.canvas_sessions.begin() as db:
        provider = await db.get(Provider, 'canvas-provider')
        provider.api_key = 'local-test-key'
        db.add(ModelSettings(id=1, default_text_model_id='canvas-text'))
    if scene_owned:
        canvas = (await seed_scene_canvas(canvas_client, '/canvases/p', json={'name': '分镜画布'})).json()['data']
        assistant_url = append_canvas_path(canvas_url(f"/canvases/p/{canvas['id']}"), '/assistant')
    else:
        canvas = (await canvas_client.post('/canvases', json={'name': '自由画布'})).json()['data']
        assistant_url = f"/canvases/{canvas['id']}/assistant"

    async def send(index, text):
        return await observe_canvas_turn(canvas_client, assistant_url, json={'request_id': f'turn-{index}', 'text': text})

    originals = ['旧镜头使用固定机位', '最近讨论一', '最近讨论二', '最近讨论三']
    for index, text in enumerate(originals):
        assert (await send(index, text)).detail['reply'] == f'答复 {text}'

    compacting = True
    result = await canvas_client.post(canvas_chat_url(assistant_url) + '/compact')
    assert result.is_success, result.text
    assert result.json()['data'] is True
    compacting = False

    summary_request = requests[-1]
    assert summary_request['model'] == 'canvas-text'
    assert not summary_request.get('tools')
    material = json.dumps(summary_request['messages'], ensure_ascii=False)
    assert '旧镜头使用固定机位' in material
    assert not any(text in material for text in originals[1:])

    snapshot = (await read_canvas_chat_snapshot(canvas_client, assistant_url)).json()['data']
    assert 'compact' in snapshot['capabilities']
    assert [turn['text'] for turn in snapshot['history']['turns']] == originals

    assert (await send(4, '继续最近的讨论')).detail['reply'] == '答复 继续最近的讨论'
    messages = requests[-1]['messages']
    assert '旧镜头约束摘要' in json.dumps(messages, ensure_ascii=False)
    assert '旧镜头使用固定机位' not in json.dumps(messages, ensure_ascii=False)
    assert [(message['role'], message['content']) for message in messages[-7:]] == [
        ('user', '最近讨论一'), ('assistant', '答复 最近讨论一'),
        ('user', '最近讨论二'), ('assistant', '答复 最近讨论二'),
        ('user', '最近讨论三'), ('assistant', '答复 最近讨论三'),
        ('user', '继续最近的讨论'),
    ]

    compacting = True
    assert (await canvas_client.post(canvas_chat_url(assistant_url) + '/compact')).json()['data'] is True
    repeated = json.dumps(requests[-1]['messages'], ensure_ascii=False)
    assert '旧镜头约束摘要' in repeated
    assert '最近讨论一' in repeated
    assert '旧镜头使用固定机位' not in repeated and '最近讨论二' not in repeated
    calls = len(requests)
    assert (await canvas_client.post(canvas_chat_url(assistant_url) + '/compact')).json()['data'] is False
    assert len(requests) == calls


@pytest.mark.asyncio
@pytest.mark.parametrize(('kind', 'status', 'code'), [
    ('failure', 502, 'CHAT_COMPACTION_FAILED'),
    ('timeout', 504, 'CHAT_COMPACTION_TIMEOUT'),
    ('concurrent', 409, 'CHAT_COMPACTION_CHANGED'),
])
async def test_compaction_keeps_the_previous_context_on_failure_or_new_turn(canvas_client, monkeypatch, kind, status, code):
    summary_started = asyncio.Event()
    release_summary = asyncio.Event()
    received = []
    real_send = httpx.AsyncClient.send

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await real_send(client, request, **kwargs)
        body = json.loads(request.content)
        received.append(body['messages'])
        if body['messages'][0]['content'].startswith('压缩较早的对话'):
            if kind == 'failure':
                return httpx.Response(503, request=request, json={'error': {'message': 'provider unavailable'}})
            if kind == 'timeout':
                raise httpx.ReadTimeout('provider timeout', request=request)
            summary_started.set()
            await release_summary.wait()
            reply = '过期摘要'
        else:
            reply = '原始答复'
        return httpx.Response(200, request=request, json={
            'id': 'answer', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
            'choices': [{'index': 0, 'finish_reason': 'stop', 'message': {'role': 'assistant', 'content': reply}}],
        })

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    async with canvas_client.canvas_sessions.begin() as db:
        provider = await db.get(Provider, 'canvas-provider')
        provider.api_key = 'local-test-key'
        db.add(ModelSettings(id=1, default_text_model_id='canvas-text'))
    canvas = (await canvas_client.post('/canvases', json={'name': '压缩时保护对话'})).json()['data']
    assistant_url = f"/canvases/{canvas['id']}/assistant"

    async def send(index, text):
        result = await observe_canvas_turn(canvas_client, assistant_url, json={'request_id': f'turn-{index}', 'text': text})
        assert result.detail['reply'] == '原始答复'

    for index, text in enumerate(['最早的对话原文', '对话一', '对话二', '对话三']):
        await send(index, text)
    compaction = asyncio.create_task(canvas_client.post(canvas_chat_url(assistant_url) + '/compact'))
    try:
        if kind == 'concurrent':
            await asyncio.wait_for(summary_started.wait(), timeout=5)
            await asyncio.wait_for(send(4, '其他窗口先发送'), timeout=5)
    finally:
        release_summary.set()
    result = await asyncio.wait_for(compaction, timeout=5)
    assert result.status_code == status, result.text
    body = result.json()
    assert body.get('message') == code or body.get('detail') == code

    await send(5, '失败后继续使用原历史')
    next_material = json.dumps(received[-1], ensure_ascii=False)
    assert '最早的对话原文' in next_material
    assert '过期摘要' not in next_material
    if kind == 'concurrent':
        assert '其他窗口先发送' in next_material


@pytest.mark.asyncio
async def test_compaction_carries_the_summary_across_a_history_that_exceeds_the_model_window(canvas_client, monkeypatch):
    batches = []
    real_send = httpx.AsyncClient.send

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await real_send(client, request, **kwargs)
        body = json.loads(request.content)
        reply = '场次答复'
        if body['messages'][0]['content'].startswith('压缩较早的对话'):
            if sum(len(message['content']) for message in body['messages']) > 8192:
                return httpx.Response(400, request=request, json={'error': {'message': 'model input too large'}})
            batches.append(body['messages'][-1]['content'])
            reply = f'摘要阶段 {len(batches)}'
        return httpx.Response(200, request=request, json={
            'id': 'answer', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
            'choices': [{'index': 0, 'finish_reason': 'stop', 'message': {'role': 'assistant', 'content': reply}}],
        })

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    async with canvas_client.canvas_sessions.begin() as db:
        provider = await db.get(Provider, 'canvas-provider')
        provider.api_key = 'local-test-key'
        model = await db.get(Model, 'canvas-text')
        model.capability_profile = {'max_input_tokens': 4096}
        db.add(ModelSettings(id=1, default_text_model_id='canvas-text'))
    canvas = (await canvas_client.post('/canvases', json={'name': '长对话压缩'})).json()['data']
    assistant_url = f"/canvases/{canvas['id']}/assistant"
    labels = [f'约束 {index:02d}。' for index in range(12)]
    for index, label in enumerate(labels):
        result = await observe_canvas_turn(canvas_client, assistant_url,
            json={'request_id': f'turn-{index}', 'text': label + '延续场次的光线。' * 130})
        assert result.detail['reply'] == '场次答复'

    compact = await canvas_client.post(canvas_chat_url(assistant_url) + '/compact')
    assert compact.is_success, compact.text
    assert compact.json()['data'] is True
    assert len(batches) > 1
    assert [label for batch in batches for label in labels if label in batch] == labels[:-3]
    assert all(f'摘要阶段 {index}' in batch for index, batch in enumerate(batches[1:], start=1))
