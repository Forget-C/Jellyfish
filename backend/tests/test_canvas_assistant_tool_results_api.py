"""Observe tool results through the canvas session and model-provider seam."""
import json

import httpx
import pytest

from app.models.llm import Model, ModelSettings, Provider
from tests.chat_events import canvas_chat_url, observe_canvas_turn, read_canvas_chat_snapshot, wait_for_chat_event
from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # pylint: disable=unused-import


@pytest.mark.asyncio
async def test_large_canvas_tool_result_keeps_evidence_and_read_coverage(canvas_client, monkeypatch):
    original = '只在本轮编辑器可见的具体说明' * 1200
    tool_results = []
    resumed_content = []
    real_send = httpx.AsyncClient.send

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await real_send(client, request, **kwargs)
        body = json.loads(request.content)
        messages = body['messages']
        if messages[-1]['role'] == 'tool':
            if messages[-1]['tool_call_id'] == 'read-large':
                tool_results.append(messages[-1])
                answer = {'role': 'assistant', 'tool_calls': [{
                    'id': 'creative-question', 'type': 'function',
                    'function': {'name': 'ask_canvas_question', 'arguments': json.dumps({
                        'question': '保留当前创作方向吗？', 'options': ['保留方向', '重新设计'],
                    }, ensure_ascii=False)},
                }]}
                finish = 'tool_calls'
            else:
                if messages[-1]['tool_call_id'] == 'creative-question':
                    resumed_content.extend(message['content'] for message in messages
                                           if message.get('tool_call_id') == 'read-large')
                else:
                    tool_results.append(messages[-1])
                answer = {'role': 'assistant', 'content': '已分析'}
                finish = 'stop'
        else:
            past_card = {'回读第一轮的 notes': 'notes', '回读未见 later': 'later'}.get(messages[-1]['content'])
            arguments = {'limit': 1}
            if past_card:
                arguments['read_reference'] = {
                    **json.loads(tool_results[0]['content'])['read_reference'], 'card_id': past_card,
                }
            answer = {'role': 'assistant', 'tool_calls': [{
                'id': 'reread' if past_card else 'read-large', 'type': 'function',
                'function': {'name': 'read_canvas', 'arguments': json.dumps(arguments)},
            }]}
            finish = 'tool_calls'
        return httpx.Response(200, request=request, json={
            'id': 'answer', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
            'choices': [{'index': 0, 'finish_reason': finish, 'message': answer}],
        })

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    async with canvas_client.canvas_sessions.begin() as db:
        provider = await db.get(Provider, 'canvas-provider')
        provider.api_key = 'local-test-key'
        db.add(Model(id='tool-model', name='tool-model', category='text', provider_id=provider.id,
                     capability_profile={'tool_calling': {'declaration': 'supported'}, 'max_input_tokens': 16000}))
        db.add(ModelSettings(id=1, default_text_model_id='tool-model'))
    canvas = (await canvas_client.post('/canvases', json={'name': '工具依据'})).json()['data']
    draft = dict(canvas['document'], cards=[
        {'id': 'notes', 'type': 'content.text', 'text': original},
        {'id': 'later', 'type': 'content.text', 'text': '稍后读取'},
    ])
    assistant = f"/canvases/{canvas['id']}/assistant"
    session = canvas_chat_url(assistant)
    turn = await observe_canvas_turn(canvas_client, assistant, json={
        'request_id': 'large-turn', 'text': '先分析 notes',
        'context': {'draft': draft, 'revision': canvas['revision'], 'scope': 'canvas'},
    })
    assert turn.event['type'] == 'question.asked', turn.detail
    [result] = tool_results
    assert result['tool_call_id'] == 'read-large'
    page = json.loads(result['content'])
    assert page['summarized'] is True
    assert [card['id'] for card in page['cards']] == ['notes']
    assert page['next_offset'] == 1
    assert original not in result['content']
    answered = await canvas_client.post(session + '/turns/large-turn/answer', json={
        'question_id': turn.detail['question']['id'], 'answer': '保留方向',
    })
    assert answered.status_code == 202, answered.text
    completed = await wait_for_chat_event(canvas_client, session, 'large-turn', 'turn.completed',
                                          after=answered.json()['data']['cursor'])
    assert completed['detail']['context']['observed_card_ids'] == ['notes']
    assert '本轮读取 1/2' in completed['detail']['reply']
    assert resumed_content == [result['content']]

    changed_draft = dict(canvas['document'], cards=[dict(draft['cards'][0], text='本轮修改后的正文')])
    turn = await observe_canvas_turn(canvas_client, assistant, json={
        'request_id': 'reread-turn', 'text': '回读第一轮的 notes',
        'context': {'draft': changed_draft, 'revision': canvas['revision'], 'scope': 'canvas'},
    })
    assert turn.event['type'] == 'turn.completed', turn.detail
    receipt = json.loads(tool_results[-1]['content'])
    assert receipt['status'] == 'available'
    assert '只在本轮编辑器可见的具体说明' in receipt['content']
    assert '本轮修改后的正文' not in receipt['content']
    assert receipt['next_offset'] == len(receipt['content'])
    assert tool_results[-1]['tool_call_id'] == 'reread'
    assert not turn.detail['context'].get('observed_card_ids')

    turn = await observe_canvas_turn(canvas_client, assistant, json={
        'request_id': 'unseen-turn', 'text': '回读未见 later',
    })
    assert turn.event['type'] == 'turn.completed', turn.detail
    assert json.loads(tool_results[-1]['content'])['status'] == 'unavailable'
    assert '稍后读取' not in tool_results[-1]['content']


@pytest.mark.asyncio
async def test_canvas_context_limit_keeps_non_streamed_prose_and_actual_read_receipts(canvas_client, monkeypatch):
    provider_requests = []
    real_send = httpx.AsyncClient.send

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await real_send(client, request, **kwargs)
        body = json.loads(request.content)
        provider_requests.append(body)
        first = body['messages'][-1]['role'] == 'user'
        prose = ('分两页检查画布。' if first else '首张卡已核对，构图依据清楚。\n\n' + json.dumps({
            'groups': ['不应公开的未完成结构' * 3500],
        }, ensure_ascii=False))
        tool_call = {
            'id': 'first-read' if first else 'remaining-read', 'type': 'function',
            'function': {'name': 'read_canvas', 'arguments': json.dumps({'offset': 0 if first else 1, 'limit': 1})},
        }
        return httpx.Response(200, request=request, json={
            'id': 'answer', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
            'choices': [{'index': 0, 'finish_reason': 'tool_calls',
                         'message': {'role': 'assistant', 'content': prose, 'tool_calls': [tool_call]}}],
        })

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    async with canvas_client.canvas_sessions.begin() as db:
        provider = await db.get(Provider, 'canvas-provider')
        provider.api_key = 'local-test-key'
        db.add(Model(id='tool-model', name='tool-model', category='text', provider_id=provider.id,
                     capability_profile={'tool_calling': {'declaration': 'supported'}, 'max_input_tokens': 16000}))
        db.add(ModelSettings(id=1, default_text_model_id='tool-model'))
    canvas = (await canvas_client.post('/canvases', json={'name': '分批读取'})).json()['data']
    assistant = f"/canvases/{canvas['id']}/assistant"
    draft = dict(canvas['document'], cards=[
        {'id': 'first', 'type': 'content.text', 'text': '构图一致'},
        {'id': 'remaining', 'type': 'content.text', 'text': '还没有核对'},
    ])
    turn = await observe_canvas_turn(canvas_client, assistant, json={
        'request_id': 'limited-read', 'text': '分别检查这两张卡',
        'context': {'draft': draft, 'revision': canvas['revision'], 'scope': 'canvas'},
    })
    assert turn.event['type'] == 'turn.interrupted', turn.detail
    assert turn.detail['error_code'] == 'ASSISTANT_CONTEXT_LIMIT_EXCEEDED'
    assert len(provider_requests) == 2
    assert '首张卡已核对，构图依据清楚。' in turn.detail['reply']
    assert '不应公开的未完成结构' not in turn.detail['reply']
    assert '上下文上限' in turn.detail['reply']
    assert '本轮读取 1/2' in turn.detail['reply']
    progress = (await read_canvas_chat_snapshot(canvas_client, assistant)).json()['data']['history']['pending_progress']
    assert progress['reply'] == turn.detail['reply']
    assert progress['read_cards'] == turn.detail['read_cards']
    assert [(card['canvas_id'], card['card_id']) for card in progress['read_cards']] == [(canvas['id'], 'first')]
    assert ('first-read', 'completed') in {(call['id'], call['state']) for call in progress['tool_calls']}


@pytest.mark.asyncio
async def test_parallel_canvas_reads_share_remaining_context_and_keep_ordinary_results(canvas_client, monkeypatch):
    provider_requests = []
    window = 16900
    real_send = httpx.AsyncClient.send

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await real_send(client, request, **kwargs)
        body = json.loads(request.content)
        provider_requests.append(body)
        message = {'role': 'assistant', 'content': '已整理本轮可用依据。'}
        offsets = {1: [0], 2: list(range(2, 16, 2))}.get(len(provider_requests))
        if offsets:
            message['tool_calls'] = [{
                'id': f'read-{offset}', 'type': 'function', 'function': {
                    'name': 'read_canvas', 'arguments': json.dumps({'offset': offset, 'limit': 2}),
                },
            } for offset in offsets]
        return httpx.Response(200, request=request, json={
            'id': 'answer', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
            'choices': [{'index': 0, 'finish_reason': 'tool_calls' if offsets else 'stop', 'message': message}],
        })

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    async with canvas_client.canvas_sessions.begin() as db:
        provider = await db.get(Provider, 'canvas-provider')
        provider.api_key = 'local-test-key'
        db.add(Model(id='tool-model', name='tool-model', category='text', provider_id=provider.id,
                     capability_profile={'tool_calling': {'declaration': 'supported'}, 'max_input_tokens': window}))
        db.add(ModelSettings(id=1, default_text_model_id='tool-model'))
    canvas = (await canvas_client.post('/canvases', json={'name': '多页画布'})).json()['data']
    cards = [{'id': f'card-{index:02}', 'type': 'content.text', 'text': f'段落{index:02} ' + '镜' * 1700}
             for index in range(16)]
    assistant = f"/canvases/{canvas['id']}/assistant"
    turn = await observe_canvas_turn(canvas_client, assistant, json={
        'request_id': 'parallel-read', 'text': '核对整张画布',
        'context': {'draft': dict(canvas['document'], cards=cards), 'revision': canvas['revision'], 'scope': 'canvas'},
    })
    assert turn.event['type'] == 'turn.completed', turn.detail
    assert len(provider_requests) == 3
    results = {int(message['tool_call_id'].removeprefix('read-')): json.loads(message['content'])
               for message in provider_requests[-1]['messages'] if message['role'] == 'tool'}
    assert sorted(results) == list(range(0, 16, 2))
    assert len(results[0]['cards']) == 2
    sizes = [len(page['cards']) for page in results.values()]
    assert 1 in sizes, sizes
    assert any(page.get('context_limited') for page in results.values())
    observed = []
    for offset, page in sorted(results.items()):
        returned = page['cards']
        assert not page.get('summarized')
        assert [card['text'] for card in returned] == [card['text'] for card in cards[offset:offset + len(returned)]]
        end = offset + len(returned)
        assert page['next_offset'] == (None if end == len(cards) else end)
        observed.extend(card['id'] for card in returned)
    assert turn.detail['context']['observed_card_ids'] == observed
    assert f'本轮读取 {len(observed)}/16' in turn.detail['reply']
    assert '上下文上限' in turn.detail['reply']
