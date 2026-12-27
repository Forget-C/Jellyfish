"""在独立 MySQL 或临时 SQLite 中验证聊天受理后台任务的两个中断次序。"""
import asyncio
import json

import httpx
import pytest
from sqlalchemy import select

from app.models.llm import Provider
from app.models.task import Task
from app.services.chat.artifact_revisions import user_turn
from app.task_worker import TaskWorker
from tests.simplification_baseline import RESULT, TEXT
from tests.chat_events import wait_for_chat_event
from tests.test_agent_tool_access import local_agent
from tests.test_lab_chat_compaction_api import canvas_client, canvas_file_store, lab


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file', 'app-handler-mysql'], indirect=True)
async def test_task_survives_lost_tool_receipt(lab, local_agent):
    client, url = lab
    identity, requests, cases, endpoint = local_agent
    async with client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).base_url = endpoint
    session = url.rsplit('/', 1)[1]
    call = [{'id': 'apply', 'type': 'function', 'function': {
        'name': 'submit_analysis_task', 'arguments': json.dumps({'operation': 'script_simplify', 'script_text': TEXT}),
    }}]

    async def tasks():
        messages = (await client.get(url + '/snapshot')).json()['data']['history']['messages']
        return [msg for msg in messages if msg['role'] == 'task']

    async def send(key):
        response = await client.post(url + '/turns', json={'request_id': key, 'text': '后台精简\n' + TEXT})
        assert response.status_code == 202, response.text

    def revoke(_request):
        identity.valid = False
        return call

    cases.append((revoke, 'tool_calls'))
    await send('denied')
    await identity.restore_for_replay()
    await wait_for_chat_event(client, url, 'denied', 'turn.failed')
    assert not await tasks()

    # 在提交事务可见后的首次身份复核处停住，让用户停止回复，模型仍未收到回执。
    resolve = identity.resolve
    reached, release = asyncio.Event(), asyncio.Event()

    async def pause(**binding):
        if not reached.is_set():
            async with client.canvas_sessions() as db:
                if await db.scalar(select(Task.id).where(Task.target_id == session)):
                    reached.set()
                    await release.wait()
        return await resolve(**binding)

    identity.resolve = pause
    cases.append((call, 'tool_calls'))
    try:
        await send('accepted')
        await asyncio.wait_for(reached.wait(), 5)
        accepted, = await tasks()
        assert accepted['status'] == 'queued' and not accepted['payload'].get('result')
        assert accepted['payload']['tool_call_id'] == 'apply'
        stop = url.replace('/sessions/chat/', '/sessions/lab/') + '/turns/accepted/stop'
        assert (await client.post(stop)).is_success
    finally:
        release.set()
        identity.resolve = resolve
    await asyncio.gather(send('accepted'), send('accepted'))
    await wait_for_chat_event(client, url, 'accepted', 'turn.stopped')
    assert await tasks() == [accepted] and len(requests) == 2

    cases.extend([(call, 'tool_calls'), ('已受理', 'stop')])
    await send('other')
    await wait_for_chat_event(client, url, 'other', 'turn.completed')
    first, second = await tasks()
    assert first == accepted and second['task_id'] != first['task_id']
    assert second['task_id'] in str(requests[-1]['request'])
    cancel = '/api/v1/film/tasks/' + second['task_id'] + '/cancel'
    identity.valid = False
    assert (await client.post(cancel, json={})).status_code == 403
    identity.valid = True
    assert await tasks() == [first, second]
    responses = await asyncio.gather(client.post(cancel, json={}), client.post(cancel, json={}))
    assert all(response.is_success for response in responses)
    unchanged, stopped = await tasks()
    assert unchanged == first and stopped['status'] == 'cancelled'
    cases.append((json.dumps(RESULT, ensure_ascii=False), 'stop'))
    async with httpx.AsyncClient() as http:
        worker = TaskWorker(client.canvas_sessions, client=http, identity_provider=identity)
        try:
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
        finally:
            worker.text_pool.shutdown(wait=True)
    completed, cancelled = await tasks()
    assert completed['task_id'] == first['task_id'] and completed['status'] == 'succeeded', completed
    assert completed['payload']['result'] == RESULT and cancelled == stopped
    assert len(requests) == 5 and TEXT in str(requests[-1]['request'])
    async with client.canvas_sessions() as db:
        execution = (await db.get(Task, first['task_id'])).execution_progress
        assert execution['layers']['operation']['settled']['requests'] == 1
        for key, count in [('accepted', 1), ('other', 2)]:
            row = await user_turn(db, session, key)
            for layer in row.payload['_execution_progress']['layers'].values():
                assert layer['settled']['tools'] == 1 and layer['settled']['requests'] == count
    print(session, first['task_id'], second['task_id'], len(requests))


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('changed_key', [False, True])
async def test_worker_recovers_original_analysis_acceptance(lab, local_agent, monkeypatch, changed_key):
    from tests.agent_validation.lab_safety import setup, state, tool
    from tests.lab_interruption import interrupt_next_request
    from tests.test_lab_stream_execution import take_over

    client, url = lab
    _, requests, cases, endpoint = local_agent
    await setup(client, endpoint)
    call = tool('submit_analysis_task', operation='script_simplify', script_text=TEXT)
    cases.extend([(call, 'tool_calls'), ('受理回执', 'stop')])
    body = {'request_id': 'verify', 'text': '后台精简\n' + TEXT}
    resume = interrupt_next_request(client, 1, before_save=True)
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    await resume()
    history = (await client.get(url + '/snapshot')).json()['data']['history']
    task, = [m for m in history['messages'] if m['role'] == 'task']
    task_id = task['task_id']
    assert (await client.post('/api/v1/film/tasks/' + task_id + '/cancel', json={})).is_success
    if changed_key:
        async with client.canvas_sessions.begin() as db:
            row = await db.get(Task, task_id)
            row.input_snapshot = {**row.input_snapshot, 'agent_request_id': 'conflict'}
    await take_over(client, monkeypatch)
    end = await wait_for_chat_event(client, url, 'verify', 'turn.completed', 'turn.failed')
    history = (await client.get(url + '/snapshot')).json()['data']['history']
    original, = [m for m in history['messages'] if m['role'] == 'task']
    assert original['task_id'] == task_id and original['status'] == 'cancelled'
    if changed_key:
        assert end['type'] == 'turn.failed' and end['payload']['error_code'] == 'LAB_CHECKPOINT_CONFLICT'
        assert len(requests) == 1
    else:
        assert end['type'] == 'turn.completed' and len(requests) == 2
        assert json.loads(requests[-1]['request']['messages'][-1]['content']) == {
            'operation': 'script_simplify', 'task_id': task_id, 'status': 'queued', 'reused': False}
    assert (await state(client, url, body))['layers']['operation']['settled']['tools'] == 1
