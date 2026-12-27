"""自由卡初稿只授权选中的生成卡，采用后从公开画布重读。"""
import json

import httpx
import pytest

from tests.chat_events import canvas_chat_action_url, observe_canvas_turn
from tests.test_canvas_assistant_edit_api import assistant_edit_model  # noqa: F401
from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # noqa: F401


@pytest.mark.asyncio
@pytest.mark.usefixtures('assistant_edit_model')
@pytest.mark.parametrize(('intent', 'whole_canvas'), [
    ('编写提示词，本次建议采用雨夜', False),
    ('帮我写一版雨夜街景文案', False),
    ('查看整张画布，帮我写一版雨夜街景文案', True),
])
async def test_write_free_prompt(canvas_client, monkeypatch, intent, whole_canvas):
    client = canvas_client
    canvas = (await client.post('/canvases', json={'name': '自由画布'})).json()['data']
    url = f"/canvases/{canvas['id']}"
    draft = {**canvas['document'], 'cards': [
        {'id': 'free', 'type': 'model.image'},
        {'id': 'other', 'type': 'content.text', 'text': '其他卡片私有内容'},
    ]}
    saved = await client.put(url, json={
        'request_id': 'seed', 'expected_revision': canvas['revision'], 'document': draft,
    })
    saved.raise_for_status()
    saved = (await client.get(url)).json()['data']
    original = httpx.AsyncClient.send
    received = []

    async def respond(session, request, **kwargs):
        if request.url.host != 'example.test':
            return await original(session, request, **kwargs)
        body = json.loads(request.content)
        received.append(json.dumps(body['messages'], ensure_ascii=False))
        message = {'role': 'assistant', 'content': '初稿已准备'}
        if len(received) <= 2:
            name = 'read_canvas' if len(received) == 1 else 'preview_canvas_changes'
            args = {} if len(received) == 1 else {'groups': [{'title': '自由初稿', 'changes': [
                {'kind': 'edit_field', 'change': {'card_id': 'free', 'text': '雨夜的街道', 'target': {
                    'kind': 'model_prompt_segment', 'segment_id': 'body', 'basis_ids': []}}}]}]}
            message['tool_calls'] = [{'id': name, 'type': 'function',
                                      'function': {'name': name, 'arguments': json.dumps(args)}}]
        return httpx.Response(200, request=request, json={
            'id': 'answer', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
            'choices': [{'index': 0, 'finish_reason': 'tool_calls' if 'tool_calls' in message else 'stop',
                         'message': message}]})

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    turn = await observe_canvas_turn(client, url + '/assistant', json={
        'request_id': 'write', 'text': intent,
        'context': {'draft': saved['document'], 'revision': saved['revision'], 'scope': 'auto', 'card_ids': ['free']}})
    assert len(received) == 3 and intent in received[0]
    assert any('其他卡片私有内容' in item for item in received) is whole_canvas
    assert turn.detail.get('proposal'), turn.detail
    decision = await client.post(canvas_chat_action_url(url, '/proposals/write'), json={
        'action': 'approve', 'expected_revision': saved['revision']})
    decision.raise_for_status()
    cards = (await client.get(url)).json()['data']['document']['cards']
    assert [card['id'] for card in cards] == ['free', 'other']
    assert cards[0]['prompt']['segments'][0]['text'] == '雨夜的街道'
