"""聊天生成只接受本入口声明的参数。通过公开会话和回环端核对受理结果。"""

import asyncio
import json

import pytest
from sqlalchemy import select

from app.models.llm import Model, ModelSettings, Provider
from app.models.task import Task
from tests.agent_validation.lab_safety import setup, state, tool
from tests.chat_events import read_chat_events, wait_for_chat_event
from tests.test_agent_tool_access import local_agent
from tests.test_lab_chat_compaction_api import canvas_client, canvas_file_store, lab
from tests.test_lab_stream_execution import take_over


async def _prepare(client, endpoint, kind):
    await setup(client, endpoint)
    if kind == 'video':
        async with client.canvas_sessions.begin() as db:
            db.add(Provider(id='local-video', provider_key='vidu', name='video', api_key='local', base_url=endpoint))
            await db.flush()
            video = await db.get(Model, 'canvas-video')
            video.name, video.provider_id = 'viduq2', 'local-video'
            (await db.get(ModelSettings, 1)).default_video_model_id = video.id


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('kind, unsupported', [('image', 'first_frame_id'), ('video', 'last_frame_id')])
async def test_reject_unsupported_reference_instead_of_silently_dropping_it(lab, local_agent, kind, unsupported):
    client, url = lab
    _, receipts, cases, endpoint = local_agent
    await _prepare(client, endpoint, kind)
    call = tool('generate_' + kind, prompt='rain', submit_only=True, **{unsupported: 'absent'})
    cases.extend([(call, 'tool_calls'), ('不应再次请求', 'stop')])
    body = {'request_id': 'unsupported', 'text': f'/{kind}gen 雨景，只提交'}
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    end = await wait_for_chat_event(client, url, 'unsupported', 'turn.failed', 'turn.completed')
    history = (await client.get(url + '/snapshot')).json()['data']['history']
    assert not [m for m in history['messages'] if m['role'] == 'task']
    assert end['type'] == 'turn.failed' and len(receipts) == 1
    failure, = [m for m in history['messages'] if m['payload'].get('tool_error')]
    assert '不支持' in failure['content']
    assert not (await state(client, url, body))['layers']['operation']['settled'].get('tools')


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('kind', ['image', 'video'])
async def test_chat_recovers_accepted_media_after_missing_tool_reply(lab, local_agent, monkeypatch, kind):
    client, url = lab
    identity, receipts, cases, endpoint = local_agent
    await _prepare(client, endpoint, kind)
    session = url.rsplit('/', 1)[1]
    cases.extend([(tool('generate_' + kind, prompt='rain', submit_only=True), 'tool_calls'), ('已受理', 'stop')])
    body = {'request_id': 'media', 'text': f'/{kind}gen 雨景，只提交'}
    reached, release = asyncio.Event(), asyncio.Event()
    resolve = identity.resolve

    async def pause(**binding):
        if not reached.is_set():
            async with client.canvas_sessions() as db:
                if await db.scalar(select(Task.id).where(Task.target_id == session)):
                    reached.set()
                    await release.wait()
        return await resolve(**binding)

    # 受理事务已提交，原聊天尚未把回执交还模型。让任务先取消，再由 Worker 接管原轮次。
    identity.resolve = pause
    try:
        assert (await client.post(url + '/turns', json=body)).status_code == 202
        await asyncio.wait_for(reached.wait(), 6)
        assert (await client.post(url + '/turns', json=body)).status_code == 202
        assert len(receipts) == 1
        history = (await client.get(url + '/snapshot')).json()['data']['history']
        queued, = [m for m in history['messages'] if m['role'] == 'task']
        task_id = queued['task_id']
        assert queued['media_receipt']['status'] == 'queued'
        assert queued['payload']['tool_call_id'] == 'rain-one'
        assert (await client.post('/api/v1/film/tasks/' + task_id + '/cancel', json={})).is_success
        await take_over(client, monkeypatch)
    finally:
        release.set()
        identity.resolve = resolve
    end = await wait_for_chat_event(client, url, 'media', 'turn.completed', 'turn.failed')
    assert end['type'] == 'turn.completed', end
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    history = (await client.get(url + '/snapshot')).json()['data']['history']
    task, = [m for m in history['messages'] if m['role'] == 'task']
    assert task['id'] == queued['id'] and task['task_id'] == task_id and task['status'] == 'cancelled'
    accepted, = [e for e in await read_chat_events(client, url) if e['type'] == 'task.accepted']
    assert accepted['turn_id'] == 'media' and accepted['payload']['task_id'] == task_id
    assert len(receipts) == 2
    result = json.loads(receipts[-1]['request']['messages'][-1]['content'])
    assert result['task_id'] == task_id and result['status'] == 'queued'
    assert (await state(client, url, body))['layers']['operation']['settled']['tools'] == 1
