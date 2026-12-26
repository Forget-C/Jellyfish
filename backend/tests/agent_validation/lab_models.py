"""S02a 隔离会话，受控端停在收到主聊天请求之后，验证原轮次的模型依据。"""

import asyncio
import json
from threading import Event

import pytest

from app.models.llm import Model, ModelSettings, Provider
from tests.chat_events import wait_for_chat_event
from tests.test_agent_tool_access import local_agent
from tests.test_lab_chat_compaction_api import canvas_client, canvas_file_store, lab


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('change', [
    'preferences', 'video', 'media_model', 'image_service', 'video_service', 'rotation', 'disabled', 'service', 'capability',
])
async def test_turn_keeps_original_service(lab, local_agent, change):
    client, url = lab
    _, receipts, cases, endpoint = local_agent
    models = url.replace('/sessions/chat/', '/sessions/lab/') + '/models'
    kind = 'video' if change.startswith('video') else 'image'
    async with client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).base_url = endpoint
        db.add(Provider(id='local-video', provider_key='vidu', name='video', api_key='local', base_url=endpoint))
        await db.flush()
        video = await db.get(Model, 'canvas-video')
        video.name, video.provider_id = 'viduq2', 'local-video'
        db.add(Model(id='new-text', provider_id='canvas-provider', category='text', name='next-text',
                     capability_profile={'native_streaming': {'declaration': 'unsupported'}}))
    assert (await client.patch(models, json={'video': 'canvas-video'})).is_success
    entered, release = Event(), Event()

    def decide(_request):
        entered.set()
        assert release.wait(10)
        return [{'id': 'image', 'type': 'function', 'function': {
            'name': 'generate_' + kind, 'arguments': json.dumps({'prompt': 'rain', 'submit_only': True}),
        }}]

    cases.extend([(decide, 'tool_calls'), ('检查完毕', 'stop'), ('下一轮', 'stop')])
    body = {'request_id': 'original', 'text': '只提交雨景' + kind}
    try:
        assert (await client.post(url + '/turns', json=body)).status_code == 202
        assert await asyncio.to_thread(entered.wait, 6)
        async with client.canvas_sessions.begin() as db:
            settings = await db.get(ModelSettings, 1)
            settings.default_image_model_id = None
            settings.default_text_model_id = 'new-text'
            provider = await db.get(Provider, 'canvas-provider')
            if change == 'rotation':
                provider.api_key = 'new-local-key'
            elif change == 'disabled':
                provider.status = 'disabled'
            elif change == 'service':
                provider.base_url = endpoint + '/other'
            elif change == 'capability':
                (await db.get(Model, 'lab-text')).capability_profile = {'tool_calling': {'declaration': 'unsupported'}}
            elif change == 'image_service':
                provider.image_base_url = endpoint + '/other'
            elif change == 'video_service':
                (await db.get(Provider, 'local-video')).video_base_url = endpoint + '/other'
            elif change == 'media_model':
                (await db.get(Model, 'canvas-image')).name = 'other-model'
        assert (await client.patch(models, json={'text': None, 'video': None})).is_success
    finally:
        release.set()
    await wait_for_chat_event(client, url, 'original', 'turn.completed', 'turn.failed')
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    history = (await client.get(url + '/snapshot')).json()['data']['history']
    original = next(m for m in history['messages'] if m['role'] == 'user')
    assert original['payload']['models'] == {'text': 'lab-text', 'image': 'canvas-image', 'video': 'canvas-video'}
    assert '_execution_progress' not in original['payload']
    tasks = [m for m in history['messages'] if m['role'] == 'task']
    if change in ('disabled', 'service', 'capability'):
        assert not tasks
        assert len(receipts) == 1
    elif change in ('media_model', 'image_service', 'video_service'):
        assert not tasks
    else:
        task, = tasks
        assert task['media_receipt']['model_id'] == 'canvas-' + kind
        assert [r['request']['model'] for r in receipts] == ['selected-lab-text'] * 2
        assert (await client.post(url + '/turns', json={'request_id': 'next', 'text': '你好'})).status_code == 202
        await wait_for_chat_event(client, url, 'next', 'turn.completed')
        assert receipts[-1]['request']['model'] == 'next-text'
