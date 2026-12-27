"""Manual compaction through the shared interaction session interface."""
import asyncio
from io import BytesIO
import json

import httpx
from PIL import Image
import pytest

from app.models.canvas_assistant import CanvasAssistantTurn
from app.models.llm import Model, ModelSettings, Provider
from tests.canvas_urls import append_canvas_path, canvas_url, seed_scene_canvas
from tests.chat_events import canvas_chat_url, observe_canvas_turn, read_canvas_chat_snapshot, read_canvas_events
from tests.test_canvas_assistant_media_api import recorded_media_storage  # pylint: disable=unused-import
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
    assert summary_request.get('max_tokens')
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
    compacting = False
    await send(5, '还有一轮')
    async with canvas_client.canvas_sessions.begin() as db:
        model = await db.get(Model, 'canvas-text')
        model.capability_profile = {'context_window': 8192, 'max_output_tokens': 8191}
    blocked = await canvas_client.post(canvas_chat_url(assistant_url) + '/compact')
    assert blocked.status_code == 422 and 'CHAT_COMPACTION_INPUT_LIMIT' in blocked.text
    assert len(requests) == calls + 1
    blocked_turn = await send(6, '窗口不足')
    assert blocked_turn.detail['error_code'] == 'ASSISTANT_CONTEXT_LIMIT_EXCEEDED'
    assert len(requests) == calls + 1
    snapshot = (await read_canvas_chat_snapshot(canvas_client, assistant_url)).json()['data']
    assert [turn['text'] for turn in snapshot['history']['turns'][:4]] == originals


@pytest.mark.asyncio
@pytest.mark.parametrize('reference_storage', ['captured', 'without-groups', 'legacy'])
async def test_canvas_summary_includes_attachment_and_frozen_cross_canvas_evidence(recorded_media_storage, monkeypatch, reference_storage):
    client = recorded_media_storage
    real_send = httpx.AsyncClient.send
    model_requests = []

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await real_send(client, request, **kwargs)
        body = json.loads(request.content)
        model_requests.append(body)
        return httpx.Response(200, request=request, json={
            'id': 'answer', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
            'choices': [{'index': 0, 'finish_reason': 'stop', 'message': {'role': 'assistant', 'content': '创作建议'}}],
        })

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    async with client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).api_key = 'local-test-key'
        (await db.get(Model, 'canvas-text')).capability_profile = {'image_inputs': {'declaration': 'supported'}}
        db.add(ModelSettings(id=1, default_text_model_id='canvas-text'))
    with BytesIO() as buffer:
        Image.new('RGB', (12, 12), 'red').save(buffer, 'PNG')
        upload = await client.post('/files/upload', files={'file': ('调色参考.png', buffer.getvalue(), 'image/png')})
    assert upload.status_code == 201, upload.text
    uploaded_file = upload.json()['data']
    file_id = uploaded_file['id']
    canvas = (await client.post('/canvases', json={'name': '当前画布'})).json()['data']
    source = (await client.post('/canvases', json={'name': '依据画布'})).json()['data']
    source_url = f"/canvases/{source['id']}"
    document = {**source['document'], 'cards': [{'id': 'previous-shot', 'type': 'content.text', 'text': '不复制完整卡片正文'}],
                'display_titles': {'card:previous-shot': '旧版镜头名'},
                'groups': [{'id': 'source-group', 'name': '来源画布中的组名', 'card_ids': ['previous-shot']}]}
    saved = await client.put(source_url, json={'request_id': 'set-source', 'expected_revision': source['revision'], 'document': document})
    assert saved.is_success, saved.text
    original_revision = saved.json()['data']['revision']
    assistant = f"/canvases/{canvas['id']}/assistant"
    pasted_group = {'id': 'source-group', 'name': '粘贴记录中的组名', 'card_ids': ['previous-shot']}
    initial = await observe_canvas_turn(client, assistant, json={'request_id': 'first', 'text': '对照这两份参考',
        'attachment_file_ids': [file_id], 'canvas_references': [{'canvas_id': source['id'], 'card_ids': ['previous-shot'],
                                                              'groups': [pasted_group]}]})
    assert initial.receipt.status_code == 202 and initial.detail['reply'] == '创作建议'
    assert any(block['type'] == 'image_url' for block in model_requests[-1]['messages'][-1]['content'])
    if reference_storage != 'captured':
        async with client.canvas_sessions.begin() as db:
            origin = await db.get(CanvasAssistantTurn, (canvas['id'], 'first'))
            receipt = dict(origin.proposal_receipt)
            references = receipt.pop('_reference_evidence')
            if reference_storage == 'without-groups':
                receipt['_reference_evidence'] = [{key: value for key, value in reference.items() if key != 'groups'}
                                                  for reference in references]
            origin.proposal_receipt = receipt
    document['display_titles']['card:previous-shot'] = '后来改的标题'
    document['groups'][0]['name'] = '后来改的组名'
    assert (await client.put(source_url, json={'request_id': 'edit-source', 'expected_revision': original_revision,
                                             'document': document})).is_success
    for index in range(3):
        sent = await observe_canvas_turn(client, assistant, json={'request_id': f'later-{index}', 'text': '后续讨论'})
        assert sent.detail['reply'] == '创作建议'
    assert (await client.post(canvas_chat_url(assistant) + '/compact')).json()['data'] is True
    material = model_requests[-1]['messages'][-1]['content']
    [turn] = json.loads(material)['turns']
    assert turn['attachments'] == [{'file_id': file_id, 'name': uploaded_file['name'], 'file_type': 'image', 'observation': 'image'}]
    group = {**pasted_group, 'name': '来源画布中的组名'} if reference_storage == 'captured' else pasted_group
    reference = {'canvas_id': source['id'], 'groups': [group]}
    if reference_storage == 'legacy':
        reference['card_ids'] = ['previous-shot']
    else:
        reference.update(revision=original_revision, name='依据画布', cards=[{'card_id': 'previous-shot', 'name': '旧版镜头名'}])
    assert turn['canvas_references'] == [reference]
    assert 'image_url' not in material and 'base64' not in material
    assert not any(text in material for text in ('后来改的标题', '后来改的组名', '不复制完整卡片正文'))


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

    if kind == 'timeout':
        count = len(received)
        retry = await canvas_client.post(canvas_chat_url(assistant_url) + '/compact')
        assert retry.status_code == 409, retry.text
        assert len(received) == count

    if kind == 'concurrent':
        snapshot = (await canvas_client.get(canvas_chat_url(assistant_url) + '/snapshot')).json()['data']
        assert snapshot['history']['turns'][-1]['text'] == '其他窗口先发送'
    await send(5, '失败后继续使用原历史')
    next_material = json.dumps(received[-1], ensure_ascii=False)
    assert '最早的对话原文' in next_material
    assert '过期摘要' not in next_material
    if kind == 'concurrent':
        assert '其他窗口先发送' in next_material


@pytest.mark.asyncio
@pytest.mark.parametrize('exhausted', [False, True])
async def test_compaction_carries_the_summary_across_a_history_that_exceeds_the_model_window(canvas_client, monkeypatch, exhausted):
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
            'usage': {'prompt_tokens': 2000, 'completion_tokens': 524288 if batches else 5},
            'id': 'answer', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
            'choices': [{'index': 0, 'finish_reason': 'stop', 'message': {'role': 'assistant', 'content': reply}}],
        })

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    async with canvas_client.canvas_sessions.begin() as db:
        provider = await db.get(Provider, 'canvas-provider')
        provider.api_key = 'local-test-key'
        model = await db.get(Model, 'canvas-text')
        model.capability_profile = {'max_input_tokens': 4096, 'max_output_tokens': 524289 if exhausted else 524288}
        db.add(ModelSettings(id=1, default_text_model_id='canvas-text'))
    canvas = (await canvas_client.post('/canvases', json={'name': '长对话压缩'})).json()['data']
    assistant_url = f"/canvases/{canvas['id']}/assistant"
    labels = [f'约束 {index:02d}。' for index in range(12)]
    for index, label in enumerate(labels):
        result = await observe_canvas_turn(canvas_client, assistant_url,
            json={'request_id': f'turn-{index}', 'text': label + '延续场次的光线。' * 130})
        assert result.detail['reply'] == '场次答复'

    compact = await canvas_client.post(canvas_chat_url(assistant_url) + '/compact')
    if exhausted:
        assert compact.status_code == 409 and 'CHAT_COMPACTION_LIMIT' in compact.text, compact.text
        assert len(batches) == 1
        snapshot = (await read_canvas_chat_snapshot(canvas_client, assistant_url)).json()['data']
        assert len(snapshot['history']['turns']) == 12
        return
    assert compact.is_success, compact.text
    assert compact.json()['data'] is True
    assert len(batches) > 1
    assert [label for batch in batches for label in labels if label in batch] == labels[:-3]
    assert all(f'摘要阶段 {index}' in batch for index, batch in enumerate(batches[1:], start=1))


@pytest.mark.asyncio
@pytest.mark.parametrize(('summary', 'stream'), [('自动整理稿', False), ('自动整理稿', True), (' ', False)])
async def test_framework_summary_never_becomes_a_reply(canvas_client, monkeypatch, summary, stream):
    received = []
    real_send = httpx.AsyncClient.send

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await real_send(client, request, **kwargs)
        body = json.loads(request.content)
        received.append(body['messages'])
        reply = {5: summary, 6: '当前回复'}.get(len(received), f'答复{len(received)}')
        if body.get('stream'):
            data = {'id': 's', 'model': 'canvas-text', 'choices': [
                {'index': 0, 'delta': {'role': 'assistant', 'content': reply}, 'finish_reason': None}]}
            return httpx.Response(200, request=request, headers={'content-type': 'text/event-stream'},
                                  content='data: ' + json.dumps(data) + '\n\n'
                                  'data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n')
        return httpx.Response(200, request=request, json={
            'id': 'answer', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
            'choices': [{'index': 0, 'finish_reason': 'stop', 'message': {'role': 'assistant', 'content': reply}}],
        })

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    async with canvas_client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).api_key = 'local-test-key'
        db.add(ModelSettings(id=1, default_text_model_id='canvas-text'))
    canvas = (await canvas_client.post('/canvases', json={'name': '超长历史'})).json()['data']
    url = f"/canvases/{canvas['id']}/assistant"
    for index in range(4):
        result = await observe_canvas_turn(canvas_client, url, json={'request_id': str(index), 'text': f'旧问题{index}'})
        assert result.detail['reply'] == f'答复{index + 1}'
    # 合成旧记录达到框架默认阈值，不替换摘要器或调整模型窗口。
    async with canvas_client.canvas_sessions.begin() as db:
        (await db.get(CanvasAssistantTurn, (canvas['id'], '0'))).reply = '早期材料' + 'x' * 710000
    result = await observe_canvas_turn(canvas_client, url, json={'request_id': 'new', 'text': '新问题', 'stream_reply': stream})
    assert '自动整理稿' not in json.dumps(await read_canvas_events(canvas_client, url), ensure_ascii=False)
    material = json.dumps(received[4], ensure_ascii=False)
    assert '早期材料' in material and '新问题' not in material
    snapshot = (await read_canvas_chat_snapshot(canvas_client, url)).json()['data']
    assert snapshot['history']['turns'][0]['reply'].startswith('早期材料')
    assert '自动整理稿' not in json.dumps(snapshot, ensure_ascii=False)
    if summary.strip():
        assert len(received) == 6 and result.detail['reply'] == '当前回复'
        reply = json.dumps(received[-1], ensure_ascii=False)
        assert '自动整理稿' in reply and '早期材料' not in reply
        assert '新问题' in reply and '答复4' in reply
    else:
        assert len(received) == 5


@pytest.mark.asyncio
async def test_compacted_canvas_history_keeps_read_references_without_replaying_tools(canvas_client, monkeypatch):
    requests = []
    real_send = httpx.AsyncClient.send

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await real_send(client, request, **kwargs)
        messages = json.loads(request.content)['messages']
        requests.append(messages)
        if len(requests) == 1:
            answer = {'role': 'assistant', 'tool_calls': [{
                'id': 'read-before', 'type': 'function',
                'function': {'name': 'read_canvas', 'arguments': '{}'},
            }]}
        elif len(requests) == 2:
            change = {'card_id': 'notes', 'target': {'kind': 'card_text'}, 'text': '新建议'}
            args = {'groups': [{'title': '修改正文', 'changes': [{'kind': 'edit_field', 'change': change}]}]}
            answer = {'role': 'assistant', 'tool_calls': [{
                'id': 'preview-before', 'type': 'function',
                'function': {'name': 'preview_canvas_changes', 'arguments': json.dumps(args)},
            }]}
        else:
            answer = {'role': 'assistant', 'content': '沿用旧决定' if len(requests) == 7 else '答复'}
        return httpx.Response(200, request=request, json={
            'id': 'answer', 'object': 'chat.completion', 'created': 1, 'model': 'canvas-text',
            'choices': [{'index': 0, 'finish_reason': 'tool_calls' if 'tool_calls' in answer else 'stop', 'message': answer}],
        })

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    async with canvas_client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).api_key = 'local-test-key'
        (await db.get(Model, 'canvas-text')).capability_profile = {'tool_calling': {'declaration': 'supported'}}
        db.add(ModelSettings(id=1, default_text_model_id='canvas-text'))
    canvas = (await canvas_client.post('/canvases', json={'name': '保留依据'})).json()['data']
    draft = dict(canvas['document'], cards=[{'id': 'notes', 'type': 'content.text', 'text': '旧卡片原文'}])
    url = f"/canvases/{canvas['id']}/assistant"
    path = f"/canvases/{canvas['id']}"
    saved = await canvas_client.put(path, json={'request_id': 'seed', 'expected_revision': canvas['revision'], 'document': draft})
    revision = saved.json()['data']['revision']
    for index in range(4):
        result = await observe_canvas_turn(canvas_client, url, json={
            'request_id': f'origin-{index}', 'text': '读卡后确认并修改正文' if index == 0 else '继续讨论',
            'context': {'draft': draft, 'revision': revision, 'scope': 'canvas'} if not index else None,
        })
        assert result.detail['reply'] == '答复'
        if not index:
            approved = await canvas_client.post(canvas_chat_url(url) + '/proposals/origin-0', json={
                'action': 'approve', 'decision_id': 'confirmed', 'expected_revision': revision,
            })
            assert approved.is_success, approved.text
            applied = (await canvas_client.get(path)).json()['data']
            assert applied['document']['cards'][0]['text'] == '新建议'
            before = (await read_canvas_chat_snapshot(canvas_client, url)).json()['data']
            [original] = before['history']['turns'][0]['approval_audit']
    assert requests[1][-1]['tool_call_id'] == 'read-before'
    assert (await canvas_client.post(canvas_chat_url(url) + '/compact')).json()['data'] is True
    await observe_canvas_turn(canvas_client, url, json={'request_id': 'new', 'text': '回顾决定'})
    assert len(requests) == 8
    assert (await canvas_client.get(path)).json()['data']['revision'] == applied['revision']
    snapshot = (await read_canvas_chat_snapshot(canvas_client, url)).json()['data']
    [decision] = snapshot['history']['turns'][0]['approval_audit']
    assert decision == original
    history = json.dumps(requests[-1], ensure_ascii=False)
    assert 'edit_outcomes' in history and decision['outcome'] in history
    assert '沿用旧决定' in history and 'origin-0' in history and 'read-before' in history
    assert '旧卡片原文' not in history and '读卡后确认' not in history
    assert not any(message['role'] == 'tool' or message.get('tool_calls') for message in requests[-1])
