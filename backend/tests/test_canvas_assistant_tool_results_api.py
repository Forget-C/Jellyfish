"""Observe tool results through the canvas session and model-provider seam."""
import json

import httpx
import pytest

from app.models.llm import Model, ModelSettings, Provider
from tests.chat_events import canvas_chat_url, observe_canvas_turn, wait_for_chat_event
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
