"""Professional skills through the public canvas assistant API."""
import json

import httpx
import pytest

from app.models.llm import Model, ModelSettings, Provider
from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # pylint: disable=unused-import
from tests.chat_events import observe_canvas_turn, read_canvas_chat_snapshot, read_canvas_events


@pytest.mark.asyncio
async def test_assistant_loads_requested_professional_skills_and_retains_their_versions(canvas_client, monkeypatch):
    calls = []
    real_send = httpx.AsyncClient.send
    cases = {
        '只从摄影角度看': ['shot-staging'],
        '先调整走位，再改写视频提示词': ['shot-staging', 'video-generation'],
        '按现有色调给一条关键帧生图提示词': ['image-generation'],
        '保留景别，只改运镜': ['video-generation'],
        '/shot-staging 预加载并再次调用': ['shot-staging'],
        '请求未收录的指引': ['missing-skill'],
    }

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await real_send(client, request, **kwargs)
        body = json.loads(request.content)
        messages = body['messages']
        question = next(message['content'] for message in reversed(messages) if message['role'] == 'user')
        tool_names = [tool['function']['name'] for tool in body['tools']]
        loaded = [message for message in messages if message['role'] == 'tool']
        answer = {'role': 'assistant', 'content': '保留已采用的景别，放慢推近，让观众先看到人物反应。'}
        reason = 'stop'
        if not loaded:
            assert 'load_canvas_skill' in tool_names
            assert not {'write_file', 'edit_file', 'execute', 'task'}.intersection(tool_names)
            system = next(message['content'] for message in messages if message['role'] == 'system')
            assert all(skill in system for skill in ('shot-staging', 'image-generation', 'video-generation'))
            assert ('固定机位' in system) == question.startswith('/shot-staging')
            answer = {'role': 'assistant', 'tool_calls': [{
                'id': f'skill-{index}', 'type': 'function', 'function': {
                    'name': 'load_canvas_skill', 'arguments': json.dumps({'skill_id': skill}),
                },
            } for index, skill in enumerate(cases[question])]}
            reason = 'tool_calls'
        elif question == '只从摄影角度看' and len(loaded) == 1:
            assert 'read_canvas_skill_example' in tool_names
            assert '固定机位' in json.loads(loaded[0]['content'])['instructions']
            answer = {'role': 'assistant', 'tool_calls': [{
                'id': 'skill-example', 'type': 'function', 'function': {
                    'name': 'read_canvas_skill_example', 'arguments': '{"skill_id":"shot-staging"}',
                },
            }]}
            reason = 'tool_calls'
        else:
            if question == '只从摄影角度看':
                assert '钥匙' in loaded[-1]['content']
                loaded = loaded[:-1]
            if question == '请求未收录的指引':
                assert 'unavailable canvas skill' in loaded[0]['content']
            else:
                calls.append([json.loads(item['content'])['id'] for item in loaded])
        return httpx.Response(200, request=request, json={
            'id': 'test-reply', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
            'choices': [{'index': 0, 'finish_reason': reason, 'message': answer}],
        })

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    async with canvas_client.canvas_sessions.begin() as db:
        provider = await db.get(Provider, 'canvas-provider')
        provider.api_key = 'local-test-key'
        model = await db.get(Model, 'canvas-text')
        model.capability_profile = {'tool_calling': {'declaration': 'supported'}}
        db.add(ModelSettings(id=1, default_text_model_id=model.id))
    canvas = (await canvas_client.post('/canvases', json={'name': '摄影讨论'})).json()['data']
    url = f"/canvases/{canvas['id']}"
    for index, (question, selected) in enumerate(cases.items()):
        command = {'request_id': f'skill-{index}', 'text': question}
        response = await observe_canvas_turn(canvas_client, url, json=command)
        assert response.receipt.status_code == 202, response.receipt.text
        result = response.detail
        assert {entry['id'] for entry in result['skills']} == set(selected) - {'missing-skill'}
        assert all(entry['name'] and entry['version'] == ('1.2.0' if entry['id'] == 'video-generation' else '1.0.0') for entry in result['skills'])
        assert '景别' in result['reply']
        assert (await observe_canvas_turn(canvas_client, url, json=command)).detail == result
    turns = (await read_canvas_chat_snapshot(canvas_client, url)).json()['data']['history']['turns']
    assert [{entry['id'] for entry in turn['skills']} for turn in turns] == [set(items) - {'missing-skill'} for items in cases.values()]
    events = await read_canvas_events(canvas_client, url)
    records = [event['detail'] for event in events if event['type'] == 'skill.completed']
    assert len(records) == sum(map(len, cases.values()))
    assert all(item['state'] == 'completed' and item['started_at'] and item['duration_ms'] >= 0 for item in records)
    assert all(set(item) == {'id', 'name', 'version', 'state', 'started_at', 'duration_ms'} for item in records)
    assert [len(turn['skill_loads']) for turn in turns] == [1, 2, 1, 1, 2, 1]
    assert [load['id'] for load in turns[-2]['skill_loads']] == ['shot-staging', 'shot-staging']
    assert turns[-1]['skill_loads'][0]['state'] == 'failed'
    assert turns[-1]['tool_calls'][0]['state'] == 'failed'
    failed, = [event['detail'] for event in events if event['type'] == 'skill.failed']
    assert failed['id'] == 'unknown-skill' and failed['state'] == 'failed'
    assert calls == list(cases.values())[:-1]
    assert (await canvas_client.get(url)).json()['data']['document'] == canvas['document']
    assert (await canvas_client.get(url + '/runtime')).json()['data']['runs'] == []


@pytest.mark.asyncio
@pytest.mark.parametrize('repeat', [False, True])
async def test_skill_preload_and_active_example_reads_share_turn_budget(canvas_client, monkeypatch, repeat):
    async with canvas_client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).api_key = 'test-key'
        (await db.get(Model, 'canvas-text')).capability_profile = {'tool_calling': {'declaration': 'supported'}}
        db.add(ModelSettings(id=1, default_text_model_id='canvas-text'))
    canvas = (await canvas_client.post('/canvases', json={'name': '摄影咨询'})).json()['data']
    url = f"/canvases/{canvas['id']}"
    real_send = httpx.AsyncClient.send
    received = []

    def call(identifier, name):
        arguments = {} if name == 'read_canvas' else {'skill_id': 'shot-staging'}
        return {'id': identifier, 'type': 'function', 'function': {'name': name, 'arguments': json.dumps(arguments)}}

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await real_send(client, request, **kwargs)
        body = json.loads(request.content)
        received.append(body)
        calls = []
        if len(received) == 1:
            calls = [call('load', 'load_canvas_skill')] + [call(f'page-{i}', 'read_canvas') for i in range(30)]
        elif len(received) == 2 or (len(received) == 3 and repeat):
            calls = [call(f'example-{len(received)}', 'read_canvas_skill_example')]
        answer = {'role': 'assistant', **({'tool_calls': calls} if calls else {'content': '保持钥匙方向。'})}
        return httpx.Response(200, request=request, json={
            'id': 'plan', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
            'choices': [{'index': 0, 'finish_reason': 'tool_calls' if calls else 'stop', 'message': answer}],
        })

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    command = {'request_id': 'skill-budget', 'text': '/plan /shot-staging 只讨论景别',
               'context': {'draft': canvas['document'], 'revision': canvas['revision'], 'scope': 'canvas'}}
    result = await observe_canvas_turn(canvas_client, url, json=command)
    assert len(received) == 3
    assert '固定机位' in str(received[0]['messages'])
    tools = {msg['tool_call_id']: msg['content'] for msg in received[-1]['messages'] if msg['role'] == 'tool'}
    assert len(tools) == 32 and '钥匙' in tools['example-2']
    assert json.loads(tools['load'])['version'] == '1.0.0'
    assert all(not tool['function']['name'].startswith('propose_') for tool in received[-1]['tools'])
    if repeat:
        assert result.event['type'] == 'turn.interrupted'
    else:
        assert result.detail['reply'] == '保持钥匙方向。'
        assert (await observe_canvas_turn(canvas_client, url, json=command)).detail == result.detail
        assert len(received) == 3
    assert (await canvas_client.get(url)).json()['data']['document'] == canvas['document']
    assert (await canvas_client.get(url + '/runtime')).json()['data']['runs'] == []


@pytest.mark.parametrize(('text', 'expected'), [
    ('不要只讨论，把这张卡的推近放慢', None),
    ('别先列计划，直接修改', None),
    ('把「只讨论」改成「先列计划」', None),
    ('只讨论，把这张卡的推近放慢好吗', 'discussion'),
    ('不要执行，先列计划', 'plan'),
    ('不要只讨论，先列计划', 'plan'),
])
def test_read_only_instruction_excludes_negations_and_quotations(text, expected):
    from app.services.generation_canvas.assistant_skills import conversation_mode
    assert conversation_mode(text) == expected
