"""同一附件作为首帧与视觉输入时的实际请求、公开事件和任务。"""
from io import BytesIO
import base64

import pytest
from PIL import Image

from app.models.llm import Model, ModelSettings, Provider
from tests.agent_validation.lab_safety import setup, tool
from tests.chat_events import read_chat_events, wait_for_chat_event
from tests.test_agent_tool_access import local_agent
from tests.test_lab_chat_compaction_api import canvas_client, canvas_file_store, lab
from tests.test_lab_stream_execution import segments


async def frame(client, endpoint, *, vision=False, first=True):
    await setup(client, endpoint, image_inputs=vision)
    async with client.canvas_sessions.begin() as db:
        db.add(Provider(id='local-video', provider_key='vidu', name='video', api_key='local', base_url=endpoint))
        await db.flush()
        video = await db.get(Model, 'canvas-video')
        video.name, video.provider_id = 'viduq2', 'local-video'
        if not first:
            video.capability_profile = {'video_modes': {'first_frame': {'supported': False}}}
        (await db.get(ModelSettings, 1)).default_video_model_id = video.id
    image = BytesIO()
    Image.new('RGB', (12, 12), 'blue').save(image, format='PNG')
    content = image.getvalue()
    upload = await client.post('/api/v1/studio/files/upload', files={'file': ('rain.png', content, 'image/png')})
    return upload.json()['data']['id'], content


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('command,vision', [('', False), ('/videogen ', True)])
async def test_first_frame_is_not_visual_evidence(lab, local_agent, command, vision):
    client, url = lab
    _, receipts, cases, endpoint = local_agent
    file_id, _ = await frame(client, endpoint, vision=vision)
    calls = tool('generate_video', prompt='push in', first_frame_id=file_id, seconds=4, submit_only=True)
    cases.extend([(calls, 'tool_calls'), ('我看见一只红狐狸', 'stop')])
    body = {'request_id': 'film', 'text': command + '把附件用作首帧推进4秒，只提交', 'file_ids': [file_id]}
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    end = await wait_for_chat_event(client, url, 'film', 'turn.completed', 'turn.failed')
    assert end['type'] == 'turn.completed', end
    messages = (await client.get(url + '/snapshot')).json()['data']['history']['messages']
    task, = [m for m in messages if m['role'] == 'task']
    assert task['media_receipt']['model_id'] == 'canvas-video'
    assert len(receipts) == 2 and task['task_id'] in str(receipts[1]['request']['messages'][-1])
    assert file_id in str(receipts[0]['request']['messages']) and 'image_url' not in str(receipts)
    assert '红狐狸' not in str(await read_chat_events(client, url))
    assert '红狐狸' not in str(messages)
    assert '仅' in end['payload']['text'] and '引用' in end['payload']['text']


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('vision', [False, True])
async def test_description_requires_actual_image(lab, local_agent, monkeypatch, vision):
    from app.core.storage import StoredFileInfo

    client, url = lab
    _, receipts, cases, endpoint = local_agent
    file_id, data = await frame(client, endpoint, vision=vision, first=False)

    async def info(*, key):
        return StoredFileInfo(key=key, url='https://example.test/image', content_type='image/png', size=len(data))

    async def download(*, key):
        return data

    monkeypatch.setattr('app.core.storage.get_file_info', info)
    monkeypatch.setattr('app.core.storage.download_file', download)
    # 先按原标识尝试执行端不支持的首帧用途，再用完全相同的文件核实主模型视觉输入。
    cases.append((tool('generate_video', prompt='push in', first_frame_id=file_id, seconds=4, submit_only=True),
                  'tool_calls'))
    submit = {'request_id': 'film', 'text': '/videogen 附件作首帧，只提交', 'file_ids': [file_id]}
    assert (await client.post(url + '/turns', json=submit)).status_code == 202
    await wait_for_chat_event(client, url, 'film', 'turn.failed')
    assert len(receipts) == 1 and 'image_url' not in str(receipts)
    cases.append(('蓝色画面', 'stop'))
    body = {'request_id': 'look', 'text': '说明附件中画面的颜色', 'file_ids': [file_id]}
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    end = await wait_for_chat_event(client, url, 'look', 'turn.completed', 'turn.failed')
    messages = (await client.get(url + '/snapshot')).json()['data']['history']['messages']
    assert not [m for m in messages if m['role'] == 'task']
    _, receipt = receipts
    if vision:
        assert base64.b64encode(data).decode() in str(receipt['request']['messages'])
        assert end['type'] == 'turn.completed' and messages[-1]['content'] == '蓝色画面'
    else:
        assert 'image_url' not in str(receipt['request']['messages'])
        assert end['type'] == 'turn.failed' and end['payload']['error_code'] == 'ASSISTANT_MODEL_INPUT_UNSUPPORTED'
        assert '蓝色画面' not in str(messages) and '蓝色画面' not in str(await read_chat_events(client, url))


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('denied', ['mode', 'other-file', 'withdrawn'])
async def test_first_frame_not_replaced_on_denial(lab, local_agent, denied):
    client, url = lab
    identity, receipts, cases, endpoint = local_agent
    file_id, _ = await frame(client, endpoint, first=denied != 'mode')

    def request(_):
        if denied == 'withdrawn':
            identity.valid = False
        first = 'absent' if denied == 'other-file' else file_id
        return tool('generate_video', prompt='push in', first_frame_id=first, seconds=4, submit_only=True)

    cases.extend([(request, 'tool_calls'), ('我看见一只红狐狸', 'stop')])
    body = {'request_id': 'blocked', 'text': '把附件用作首帧推进4秒，只提交', 'file_ids': [file_id]}
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    if denied == 'withdrawn':
        await identity.restore_for_replay()
    end = await wait_for_chat_event(client, url, 'blocked', 'turn.completed', 'turn.failed')
    assert end['type'] == 'turn.failed'
    messages = (await client.get(url + '/snapshot')).json()['data']['history']['messages']
    assert not [m for m in messages if m['role'] == 'task']
    assert '红狐狸' not in str(messages) and '红狐狸' not in str(await read_chat_events(client, url))
    assert len(receipts) == 1


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_deleted_attachment_is_not_substituted(lab, local_agent):
    client, url = lab
    _, receipts, _, endpoint = local_agent
    file_id, _ = await frame(client, endpoint)
    assert (await client.delete('/api/v1/studio/files/' + file_id)).status_code == 200
    body = {'request_id': 'gone', 'text': '把附件用作首帧推进4秒，只提交', 'file_ids': [file_id]}
    sent = await client.post(url + '/turns', json=body)
    assert sent.status_code == 422 and 'Attachment unavailable' in sent.text
    assert not receipts and not (await client.get(url + '/snapshot')).json()['data']['history']['messages']


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_shortcut_never_streams_unobserved_visual_claims(lab, segments):
    client, url = lab
    server, requests, release = segments
    server.reason = 'stop'
    release.set()
    endpoint = f'http://127.0.0.1:{server.server_port}/v1'
    file_id, _ = await frame(client, endpoint)
    await setup(client, endpoint, image_inputs=True, native_streaming=True)
    body = {'request_id': 'claim', 'text': '/videogen 先说明首帧画面', 'file_ids': [file_id]}
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    event = await wait_for_chat_event(client, url, 'claim', 'turn.failed', 'turn.completed')
    assert event['payload']['error_code'] == 'ASSISTANT_MODEL_INPUT_UNSUPPORTED'
    assert not [e for e in await read_chat_events(client, url) if e['type'] == 'message.updated']
    assert len(requests) == 1 and requests[0]['stream'] and 'image_url' not in str(requests)
