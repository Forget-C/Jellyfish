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


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_submitted_video_can_be_found_by_its_authorized_frame(lab, local_agent):
    from tests.agent_validation.lab_frames import frame
    from tests.agent_validation.lab_tool_calls import read

    client, url = lab
    _, receipts, cases, endpoint = local_agent
    file_id, _ = await frame(client, endpoint)
    cases.extend([(tool('generate_video', prompt='rain', first_frame_id=file_id, seconds=4, submit_only=True),
                   'tool_calls'), ('受理', 'stop')])
    body = {'request_id': 'film', 'text': '/videogen 首帧，只提交', 'file_ids': [file_id]}
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    await wait_for_chat_event(client, url, 'film', 'turn.completed')
    original = json.loads(receipts[-1]['request']['messages'][-1]['content'])
    ref = {'turn_id': 'film', 'tool_call_id': 'rain-one', 'file_id': file_id}
    task_id = original['task_id']
    assert (await client.post('/api/v1/film/tasks/' + task_id + '/cancel', json={})).is_success
    cases.extend([(read('find', file_id=file_id), 'tool_calls'), (read('then', **ref), 'tool_calls'),
                  (read('now', view='current', **ref), 'tool_calls'), ('已取消', 'stop')])
    body = {'request_id': 'lookup', 'text': '按首帧核对原回执和任务状态'}
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    await wait_for_chat_event(client, url, 'lookup', 'turn.completed')
    index, old, now = [json.loads(r['request']['messages'][-1]['content']) for r in receipts[-3:]]
    assert index['results'] == [{**ref, 'task_id': task_id, 'tool': 'generate_video'}]
    assert json.loads(old['content']) == original and original['status'] == 'queued'
    assert json.loads(now['content'])['status'] == 'cancelled'
    assert (await state(client, url, body))['layers']['operation']['settled']['tools'] == 3

    # 收到查询指令后撤销资格，工具不得再把回执交给下一次主请求。
    def revoke(_):
        local_agent[0].valid = False
        return read('blocked', **ref)

    cases.extend([(revoke, 'tool_calls'), ('误送', 'stop')])
    body = {'request_id': 'denied', 'text': '再查一次原回执'}
    before = len(receipts)
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    await local_agent[0].restore_for_replay()
    await wait_for_chat_event(client, url, 'denied', 'turn.failed')
    assert len(receipts) == before + 1


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('conflict', ['removed', 'decision', 'receipt', 'missing_card', 'none'])
async def test_worker_checks_task_before_replaying_saved_receipt(lab, local_agent, monkeypatch, conflict):
    from app.models.experiment_sessions import ExperimentMessage, ExperimentSession
    from tests.lab_interruption import interrupt_next_request

    client, url = lab
    _, receipts, cases, endpoint = local_agent
    await _prepare(client, endpoint, 'image')
    cases.extend([(tool('generate_image', prompt='rain', submit_only=True), 'tool_calls'), ('已受理', 'stop')])
    body = {'request_id': 'verify', 'text': '/imagegen 雨景，只提交'}
    resume = interrupt_next_request(client, 1, before_save=conflict == 'missing_card')
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    await resume()
    history = (await client.get(url + '/snapshot')).json()['data']['history']
    task, = [m for m in history['messages'] if m['role'] == 'task']
    task_id = task['task_id']
    assert (await client.post('/api/v1/film/tasks/' + task_id + '/cancel', json={})).is_success
    async with client.canvas_sessions.begin() as db:
        if conflict == 'removed':
            (await db.get(Task, task_id)).target_removed = True
        elif conflict == 'decision':
            session = await db.get(ExperimentSession, url.rsplit('/', 1)[1])
            execution = json.loads(json.dumps(session.chat_execution))
            execution['steps'][0]['tool_calls'][0]['args']['prompt'] = 'sun'
            session.chat_execution = execution
        elif conflict == 'receipt':
            row = await db.scalar(select(ExperimentMessage).where(ExperimentMessage.role == 'user'))
            payload = json.loads(json.dumps(row.payload))
            payload['_chat_tool_results']['rain-one']['content'] = '{"status":"succeeded"}'
            row.payload = payload
        elif conflict == 'missing_card':
            await db.delete(await db.scalar(select(ExperimentMessage).where(ExperimentMessage.task_id == task_id)))
    await take_over(client, monkeypatch)
    end = await wait_for_chat_event(client, url, 'verify', 'turn.completed', 'turn.failed')
    if conflict == 'none':
        assert end['type'] == 'turn.completed', end
        saved = json.loads(receipts[-1]['request']['messages'][-1]['content'])
        assert saved['task_id'] == task_id and saved['status'] == 'queued'
    else:
        assert end['type'] == 'turn.failed', end
        assert end['payload']['error_code'] == 'LAB_CHECKPOINT_CONFLICT'
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    accepted, = [e for e in await read_chat_events(client, url) if e['type'] == 'task.accepted']
    assert accepted['payload']['task_id'] == task_id and len(receipts) == (2 if conflict == 'none' else 1)
    assert (await state(client, url, body))['layers']['operation']['settled']['tools'] == 1
