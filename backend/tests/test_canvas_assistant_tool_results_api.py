"""Observe tool results through the canvas session and model-provider seam."""
import json

import httpx
import pytest

from app.models.llm import Model, ModelSettings, Provider
from tests.chat_events import canvas_chat_url, observe_canvas_turn, read_canvas_chat_snapshot, wait_for_chat_event
from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # pylint: disable=unused-import


@pytest.mark.asyncio
async def test_large_canvas_tool_result_keeps_evidence_and_read_coverage(canvas_client, monkeypatch):
    original = '只在本轮编辑器可见的具体说明' * 1200 + '黄昏逆光' + '未请求的尾段'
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
                detail = json.loads(messages[-1]['content']) if messages[-1]['tool_call_id'] == 'excerpt' else {}
                answer = {'role': 'assistant', 'content': '应考虑轮廓光' if detail.get('content') == '黄昏逆光' else '已分析'}
                finish = 'stop'
        else:
            past_card = {'回读第一轮的 notes': 'notes', '回读未见 later': 'later', '只核对光线': 'notes', '无效长度': 'notes'}.get(messages[-1]['content'])
            arguments = {'limit': 1, 'card_type': 'content.text'}
            if past_card:
                arguments['read_reference'] = {
                    **json.loads(tool_results[0]['content'])['read_reference'], 'card_id': past_card,
                }
            excerpt = messages[-1]['content'] == '只核对光线'
            if messages[-1]['content'] == '无效长度':
                arguments['read_reference']['char_limit'] = 0
            if excerpt:
                arguments['offset'] = light_offset
                arguments['read_reference']['char_limit'] = 4
            answer = {'role': 'assistant', 'tool_calls': [{
                'id': 'excerpt' if excerpt else 'reread' if past_card else 'read-large', 'type': 'function',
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
        {'id': 'image', 'type': 'model.image'},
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
    assert page['card_type'] == 'content.text' and page['view'] == 'detail'
    assert page['available_card_count'] == 2
    assert [card['id'] for card in page['cards']] == ['notes']
    assert page['next_offset'] == 1
    assert original not in result['content']
    answered = await canvas_client.post(session + '/turns/large-turn/answer', json={
        'question_id': turn.detail['question']['id'], 'answer': '保留方向',
    })
    assert answered.status_code == 202, answered.text
    completed = await wait_for_chat_event(canvas_client, session, 'large-turn', 'turn.completed',
                                          after=answered.json()['data']['cursor'])
    assert completed['detail']['context']['observed_card_ids'] == []
    assert '本轮读取 0/2' in completed['detail']['reply']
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
    light_offset = receipt['content'].index('只在本轮') + original.index('黄昏逆光')
    turn = await observe_canvas_turn(canvas_client, assistant, json={
        'request_id': 'excerpt-turn', 'text': '只核对光线',
        'context': {'draft': changed_draft, 'revision': canvas['revision'], 'scope': 'canvas'},
    })
    assert turn.event['type'] == 'turn.completed', turn.detail
    fragment = json.loads(tool_results[-1]['content'])
    assert fragment['content'] == '黄昏逆光'
    assert fragment['next_offset'] == light_offset + 4
    assert '应考虑轮廓光' in turn.detail['reply']
    assert not turn.detail.get('proposal')
    assert not turn.detail['context'].get('observed_card_ids')

    turn = await observe_canvas_turn(canvas_client, assistant, json={
        'request_id': 'unseen-turn', 'text': '回读未见 later',
    })
    assert turn.event['type'] == 'turn.completed', turn.detail
    assert json.loads(tool_results[-1]['content'])['status'] == 'unavailable'
    assert '稍后读取' not in tool_results[-1]['content']

    turn = await observe_canvas_turn(canvas_client, assistant, json={
        'request_id': 'invalid-length', 'text': '无效长度',
    })
    assert turn.event['type'] == 'turn.completed', turn.detail
    assert 'char_limit' in tool_results[-1]['content']
    assert '只在本轮' not in tool_results[-1]['content']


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
@pytest.mark.parametrize(('name', 'copies'), [
    ('inspect_canvas_inputs', 1750), ('preview_canvas_changes', 1750),
    ('preview_canvas_changes', 1200), ('delegate_canvas_tasks', 560),
])
async def test_large_canvas_result_before_model_context_and_scoped_reread(canvas_client, monkeypatch, name, copies):
    original = '当时实际采用的原文' * copies
    only_summary = name == 'preview_canvas_changes' and copies == 1750
    tool_results = []
    specialist_calls = []
    resumed_results = []
    real_send = httpx.AsyncClient.send
    cards = []
    text = '检查实际采用的提示词'
    if name == 'inspect_canvas_inputs':
        args = {'card_id': 'video'}
        cards = [{
            'id': 'video', 'type': 'model.video',
            'prompt': {'segments': [{'id': 'prompt', 'kind': 'text', 'text': original}]},
        }]
    elif name == 'preview_canvas_changes':
        cards = [{'id': 'notes', 'type': 'content.text', 'text': original}]
        text = '把所选卡的文字改为新正文'
        args = {'groups': [{'title': '修改正文', 'changes': [{'kind': 'edit_field', 'change': {
            'card_id': 'notes', 'target': {'kind': 'card_text'}, 'text': '新正文' * (2000 if copies == 1200 else 1),
        }}]}]}
    else:
        args = {'tasks': [{'id': f'specialist-{i}', 'role': 'storyboard-design', 'task': f'规划独立镜头 {i}'}
                          for i in range(4)]}

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await real_send(client, request, **kwargs)
        body = json.loads(request.content)
        received = [message for message in body['messages'] if message['role'] == 'tool']
        system = body['messages'][0]['content']
        user = next(message['content'] for message in reversed(body['messages']) if message['role'] == 'user')
        message = {'role': 'assistant', 'content': '已检查本轮实际依据。'}
        if '不得写入画布、审批、提交生成或继续委派' in system:
            specialist_calls.append(json.loads(user)['任务'])
            message['content'] = original
        elif user.startswith('回读旧工具结果') and not received:
            message['tool_calls'] = [{
                'id': 'reread-result', 'type': 'function', 'function': {
                    'name': 'read_canvas', 'arguments': json.dumps({'read_reference': tool_results[0]['read_reference']}),
                },
            }]
        elif received and received[-1]['tool_call_id'] == 'inspect-question':
            resumed_results.extend(json.loads(item['content']) for item in received if item['tool_call_id'] == name)
        elif only_summary and received and received[-1]['tool_call_id'] == name:
            tool_results.append(received[-1]['content'])
        elif received and received[-1]['tool_call_id'] in (name, 'reread-result'):
            assert received[-1]['content'].startswith('{'), received[-1]['content']
            tool_results.append(json.loads(received[-1]['content']))
            if received[-1]['tool_call_id'] == 'inspect_canvas_inputs':
                message['tool_calls'] = [{
                    'id': 'inspect-question', 'type': 'function', 'function': {
                        'name': 'ask_canvas_question', 'arguments': json.dumps({
                            'question': '继续采用本轮实际提示词吗？', 'options': ['继续采用', '暂缓'],
                        }, ensure_ascii=False),
                    },
                }]
        else:
            tool_name, call_args = (name, args) if received else ('read_canvas', {})
            message['tool_calls'] = [{'id': tool_name, 'type': 'function',
                                      'function': {'name': tool_name, 'arguments': json.dumps(call_args)}}]
        return httpx.Response(200, request=request, json={
            'id': 'answer', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
            'choices': [{'index': 0, 'finish_reason': 'tool_calls' if 'tool_calls' in message else 'stop', 'message': message}],
        })

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    async with canvas_client.canvas_sessions.begin() as db:
        provider = await db.get(Provider, 'canvas-provider')
        provider.api_key = 'local-test-key'
        db.add(Model(id='tool-model', name='tool-model', category='text', provider_id=provider.id,
                     capability_profile={'tool_calling': {'declaration': 'supported'}, 'max_input_tokens': 32000 if copies == 1200 else 16000}))
        db.add(ModelSettings(id=1, default_text_model_id='tool-model'))
    canvas = (await canvas_client.post('/canvases', json={'name': '超大依据'})).json()['data']
    url = f"/canvases/{canvas['id']}"
    draft = dict(canvas['document'], cards=cards)
    if name == 'preview_canvas_changes':
        save = await canvas_client.put(url, json={
            'request_id': 'save-original', 'expected_revision': canvas['revision'], 'document': draft,
        })
        assert save.status_code == 200, save.text
        canvas = save.json()['data']
    assistant = url + '/assistant'
    turn = await observe_canvas_turn(canvas_client, assistant, json={
        'request_id': 'result-turn', 'text': text,
        'context': {'draft': draft, 'revision': canvas['revision'], 'scope': 'canvas'},
    })
    if name == 'inspect_canvas_inputs':
        assert turn.event['type'] == 'question.asked', turn.detail
        session = canvas_chat_url(assistant)
        answered = await canvas_client.post(session + '/turns/result-turn/answer', json={
            'question_id': turn.detail['question']['id'], 'answer': '继续采用',
        })
        assert answered.status_code == 202, answered.text
        await wait_for_chat_event(canvas_client, session, 'result-turn', 'turn.completed',
                                  after=answered.json()['data']['cursor'])
        assert resumed_results == tool_results
    else:
        assert turn.event['type'] == 'turn.completed', turn.detail
    [receipt] = tool_results
    if only_summary:
        assert '请先用 read_canvas' in receipt
        assert not turn.detail.get('proposal')
        assert '尚未读取可用于修改的卡片正文' in turn.detail['reply']
        assert (await canvas_client.get(url)).json()['data']['revision'] == canvas['revision']
        return
    assert receipt['status'] == 'success'
    assert receipt['summarized'] is True
    assert receipt['read_reference'] == {'turn_id': 'result-turn', 'tool_call_id': name}
    assert original not in json.dumps(receipt, ensure_ascii=False)
    if name == 'inspect_canvas_inputs':
        assert receipt['card_id'] == 'video'
    elif name == 'preview_canvas_changes':
        assert receipt['preview_id']
        assert receipt['groups'][0]['card_ids'] == ['notes']
        assert turn.detail['proposal']['before'] == original
    else:
        assert len(specialist_calls) == 4
        assert [task['status'] for task in receipt['subtasks']] == ['completed'] * 4
        assert [task['result'] for task in turn.detail['subtasks']] == [original] * 4

    turn = await observe_canvas_turn(canvas_client, assistant, json={
        'request_id': 'reread-turn', 'text': '回读旧工具结果',
    })
    assert turn.event['type'] == 'turn.completed', turn.detail
    reread = tool_results[-1]
    assert reread['status'] == 'available'
    assert reread['read_reference']['tool_call_id'] == name
    assert original[:500] in reread['content']
    assert reread['next_offset'] == len(reread['content'])
    if name == 'delegate_canvas_tasks':
        assert len(specialist_calls) == 4


@pytest.mark.asyncio
async def test_parallel_canvas_reads_share_remaining_context_and_keep_ordinary_results(canvas_client, monkeypatch):
    provider_requests = []
    window = 17400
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
    assert 1 in sizes and 0 in sizes, sizes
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
