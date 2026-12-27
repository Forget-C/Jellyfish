"""实验室模型实收的工具范围与实际任务受理结果。"""

import asyncio
import json
from threading import Event

import pytest

from app.models.llm import Model, ModelSettings, Provider
from tests.agent_validation.lab_safety import state
from tests.chat_events import wait_for_chat_event
from tests.test_agent_tool_access import local_agent
from tests.test_lab_chat_compaction_api import canvas_client, canvas_file_store, lab


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('command', ['image', 'video', 'natural', 'reference'])
async def test_media_command_limits_tools(lab, local_agent, command):
    client, url = lab
    _, receipts, cases, endpoint = local_agent
    async with client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).base_url = endpoint
        if command in ('image', 'video'):
            db.add(Provider(id='local-video', provider_key='vidu', name='video', api_key='local', base_url=endpoint))
            await db.flush()
            video = await db.get(Model, 'canvas-video')
            video.name, video.provider_id = 'viduq2', 'local-video'
            (await db.get(ModelSettings, 1)).default_video_model_id = video.id
    kind = 'video' if command == 'video' else 'image'
    calls = [{'id': 'rain', 'type': 'function', 'function': {
        'name': 'generate_' + kind, 'arguments': json.dumps({'prompt': 'rain', 'submit_only': True}),
    }}]
    cases.extend([(calls, 'tool_calls'), ('已提交', 'stop')])
    text = '生成雨景图片' if command == 'natural' else f'/{command}gen 雨景'
    body = {'request_id': 'media', 'text': text + '，只提交'}
    if command == 'reference':
        uploaded = await client.post('/api/v1/studio/files/upload', files={'file': ('rain.png', b'rain', 'image/png')})
        file_id = uploaded.json()['data']['id']
        body.update(text='把附件用作参考图生成雨景，只提交', file_ids=[file_id])
        calls[0]['function']['arguments'] = json.dumps({'prompt': 'rain', 'reference_file_ids': [file_id], 'submit_only': True})
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    await wait_for_chat_event(client, url, 'media', 'turn.completed')
    history = (await client.get(url + '/snapshot')).json()['data']['history']
    task, = [m for m in history['messages'] if m['role'] == 'task']
    assert task['media_receipt']['model_id'] == 'canvas-' + kind
    progress = await state(client, url, body)
    assert progress['layers']['operation']['settled']['tools'] == 1
    loads = history['messages'][-1]['payload'].get('skill_loads', [])
    if command in ('image', 'video'):
        load, = loads
        assert set(load) == {'id', 'name', 'version', 'state', 'started_at', 'duration_ms'}
        assert load['id'] == kind + '-generation'
        assert load['version'] and load['state'] == 'completed' and load['duration_ms'] >= 0
    else:
        assert not loads
    assert len(receipts) == 2
    assert task['task_id'] in str(receipts[-1]['request']['messages'][-1])
    for receipt in receipts:
        names = {entry['function']['name'] for entry in receipt['request']['tools']}
        if command == 'natural':
            assert 'generate_image' in names and 'generate_video' not in names
        elif command == 'reference':
            assert names == {'generate_image'}
            assert file_id in str(receipt['request']['messages']) and 'image_url' not in str(receipt['request']['messages'])
        else:
            assert names == {'generate_' + kind}
            guidance = '一个时刻' if kind == 'image' else '主运动'
            assert guidance in str(receipt['request']['messages'][0])
            assert 'load_canvas_skill' not in str(receipt['request'])


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('missing', ['results', 'model'])
async def test_missing_tool_basis_preserves_plain_chat(lab, local_agent, missing):
    client, url = lab
    _, receipts, cases, endpoint = local_agent
    async with client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).base_url = endpoint
        if missing == 'results':
            (await db.get(Model, 'lab-text')).capability_profile = {'native_streaming': False, 'tool_results': False}
        elif missing == 'model':
            (await db.get(ModelSettings, 1)).default_image_model_id = None
    cases.append(('雨停了', 'stop'))
    denied = await client.post(url + '/turns', json={'request_id': 'image', 'text': '/imagegen 雨景'})
    assert denied.status_code == 422
    assert ('CHAT_TOOL_MODEL_REQUIRED' if missing == 'results' else 'CHAT_IMAGE_MODEL_REQUIRED') in denied.text
    assert not receipts
    assert (await client.post(url + '/turns', json={'request_id': 'plain', 'text': '你好'})).status_code == 202
    await wait_for_chat_event(client, url, 'plain', 'turn.completed')
    history = (await client.get(url + '/snapshot')).json()['data']['history']
    assert [m['role'] for m in history['messages']] == ['user', 'assistant']
    receipt, = receipts
    names = {entry['function']['name'] for entry in receipt['request'].get('tools', [])}
    if missing == 'results':
        assert not names
    else:
        assert not {'generate_image', 'generate_video'} & names


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_shortcut_rejects_unrelated_analysis(lab, local_agent):
    client, url = lab
    _, receipts, cases, endpoint = local_agent
    async with client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).base_url = endpoint
    calls = [{'id': 'analysis', 'type': 'function', 'function': {
        'name': 'submit_analysis_task', 'arguments': json.dumps({'operation': 'script_simplify', 'script_text': '雨'}),
    }}]
    cases.append((calls, 'tool_calls'))
    body = {'request_id': 'media', 'text': '/imagegen 雨景'}
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    event = await wait_for_chat_event(client, url, 'media', 'turn.failed')
    assert event['payload']['error_code'] == 'CHAT_TOOL_MODEL_REQUIRED'
    progress = await state(client, url, body)
    assert not progress['layers']['operation']['settled'].get('tools')
    history = (await client.get(url + '/snapshot')).json()['data']['history']
    assert not [m for m in history['messages'] if m['role'] == 'task']
    assert len(receipts) == 1


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_result_lookup_requires_current_tool_permission(lab, local_agent):
    client, url = lab
    _, receipts, cases, endpoint = local_agent
    async with client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).base_url = endpoint
    entered, release = Event(), Event()

    def lookup(_request):
        entered.set()
        assert release.wait(10)
        return [{'id': 'read', 'type': 'function', 'function': {'name': 'read_tool_result', 'arguments': '{}'}}]

    cases.append((lookup, 'tool_calls'))
    try:
        body = {'request_id': 'lookup', 'text': '查看此前任务'}
        assert (await client.post(url + '/turns', json=body)).status_code == 202
        assert await asyncio.to_thread(entered.wait, 6)
        async with client.canvas_sessions.begin() as db:
            (await db.get(Model, 'lab-text')).capability_profile = {'native_streaming': False, 'tool_results': False}
    finally:
        release.set()
    await wait_for_chat_event(client, url, 'lookup', 'turn.failed')
    history = (await client.get(url + '/snapshot')).json()['data']['history']
    assert not history['tool_calls'].get('lookup')
    assert len(receipts) == 1


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_missing_video_model_reports_real_limit(lab, local_agent):
    client, url = lab
    _, receipts, cases, endpoint = local_agent
    async with client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).base_url = endpoint
    calls = [{'id': 'video', 'type': 'function', 'function': {
        'name': 'generate_video', 'arguments': json.dumps({'prompt': 'rain', 'submit_only': True}),
    }}]
    cases.append((calls, 'tool_calls'))
    body = {'request_id': 'video', 'text': '只提交雨景视频'}
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    event = await wait_for_chat_event(client, url, 'video', 'turn.failed')
    assert event['payload']['error_code'] == 'CHAT_VIDEO_MODEL_REQUIRED'
    history = (await client.get(url + '/snapshot')).json()['data']['history']
    assert not [m for m in history['messages'] if m['role'] == 'task']
    assert len(receipts) == 1
