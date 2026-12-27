"""实际 Worker 重领仍在等待模型的聊天，原执行者只能补本次用量。"""
import asyncio
from datetime import datetime, timedelta, UTC
import json
from threading import Event

import pytest

from app.models.experiment_sessions import ExperimentSession
from app.task_worker import TaskWorker
from tests.agent_validation.lab_safety import setup, state, tool
from tests.chat_events import read_chat_events
from tests.lab_interruption import interrupt_next_request
from tests.test_agent_tool_access import local_agent
from tests.test_lab_chat_compaction_api import canvas_client, canvas_file_store, lab


async def expire(client, url):
    """只改变隔离库的到期事实，不替代领取或恢复。"""
    async with client.canvas_sessions.begin() as db:
        session = await db.get(ExperimentSession, url.rsplit('/', 1)[1])
        assert session.chat_lease_until is not None
        session.chat_lease_until = datetime.now(UTC).replace(tzinfo=None) - timedelta(seconds=1)
        return session.chat_execution['owner']


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('same_worker', [True, False])
async def test_expired_worker_cannot_deliver_late_tool(lab, local_agent, same_worker):
    client, url = lab
    identity, requests, cases, endpoint = local_agent
    await setup(client, endpoint)
    entered, release = Event(), Event()

    def late(request):
        entered.set()
        assert release.wait(15)
        return tool('generate_image', prompt='迟到的图', submit_only=True)

    draft = {'simplified_script_text': '雨停。', 'simplification_summary': '保留转折。'}
    cases.extend([(tool('simplify_script', script_text='天亮时雨停了。'), 'tool_calls'),
                  (tool('ScriptSimplificationResult', **draft), 'tool_calls'), (late, 'tool_calls')])
    resume = interrupt_next_request(client, 2)
    body = {'request_id': 'recover', 'text': '请精简天亮时雨停了。'}
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    await resume()
    snapshot = (await client.get(url + '/snapshot')).json()['data']['history']
    previous, = snapshot['tool_calls']['recover']
    assert previous['state'] == 'completed' and previous['duration_ms'] >= 0
    interrupted = await state(client, url, body)
    assert interrupted['active_ms'] > 0
    original = await expire(client, url)
    await asyncio.sleep(.3)
    assert await state(client, url, body) == interrupted
    first = TaskWorker(client.canvas_sessions, identity_provider=identity)
    second = first if same_worker else TaskWorker(client.canvas_sessions, identity_provider=identity)
    try:
        await first.tick()
        assert await asyncio.to_thread(entered.wait, 6), requests
        assert json.loads(requests[-1]['request']['messages'][-1]['content']) == draft
        assert await expire(client, url) != original
        await second.tick()
        async with asyncio.timeout(3):
            while True:
                events = await read_chat_events(client, url)
                if events[-1]['type'] == 'turn.failed':
                    break
                await asyncio.sleep(.05)
        assert events[-1]['payload']['error_code'] == 'LAB_DISPATCH_UNKNOWN'
        before = await state(client, url, body)
        assert before['layers']['operation']['reserved']['requests'] == 1
        assert before['active_ms'] > interrupted['active_ms']
        assert before['active_through_ms'] - interrupted['active_through_ms'] >= (
            before['active_ms'] - interrupted['active_ms'] + 290)
        print('reclaim', same_worker, interrupted['active_ms'], before['active_ms'])
    finally:
        release.set()
        for worker in {first, second}:
            await asyncio.gather(*list(worker.chat_jobs.values()))
            worker.text_pool.shutdown(wait=True)
    assert len(requests) == 3
    assert await read_chat_events(client, url) == events
    history = (await client.get(url + '/snapshot')).json()['data']['history']
    assert not history['active_turn'] and not any(m['role'] == 'task' for m in history['messages'])
    assert history['tool_calls']['recover'] == [previous]
    after = await state(client, url, body)
    assert after['operation_id'] == before['operation_id']
    assert after['active_ms'] == before['active_ms'] == after['operation_active_ms']
    assert sum(c['status'] == 'late' for c in after['calls'].values()) == 1
    for layer in after['layers'].values():
        assert layer['settled']['requests'] == 3
        assert layer['settled']['tools'] == 1
        assert layer['reserved'].get('requests', 0) == 0


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('changed', ['generation', 'type', 'member'])
async def test_recovery_cannot_borrow_another_origin(lab, local_agent, changed):
    client, url = lab
    identity, requests, cases, endpoint = local_agent
    await setup(client, endpoint)
    resume = interrupt_next_request(client, 0)
    body = {'request_id': 'change', 'text': '只答本轮'}
    cases.append(('不应交付', 'stop'))
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    await resume()
    await expire(client, url)
    sid = url.rsplit('/', 1)[1]
    async with client.canvas_sessions.begin() as db:
        session = await db.get(ExperimentSession, sid)
        if changed == 'generation':
            session.conversation_generation += 1
        elif changed == 'type':
            session.lab_type = 'text'
        else:
            identity.valid = False
    worker = TaskWorker(client.canvas_sessions, identity_provider=identity)
    try:
        await worker.tick()
        await asyncio.gather(*list(worker.chat_jobs.values()))
    finally:
        identity.valid = True
        worker.text_pool.shutdown(wait=True)
    assert not requests
    if changed == 'type':
        # 即使旧数据夹带过期租约，试模也不能由聊天调度接管或写回。
        async with client.canvas_sessions() as db:
            assert (await db.get(ExperimentSession, sid)).active_turn == body['request_id']
    else:
        events = await read_chat_events(client, url)
        assert events[-1]['type'] == 'turn.failed'
        assert not events[-1]['payload']['text']


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_stopping_an_abandoned_turn_keeps_the_last_known_activity(lab, local_agent):
    client, url = lab
    _, requests, cases, endpoint = local_agent
    await setup(client, endpoint)
    cases.append((tool('simplify_script', script_text='天亮时雨停了。'), 'tool_calls'))
    interrupted = interrupt_next_request(client, 1)
    body = {'request_id': 'lost', 'text': '请精简天亮时雨停了。'}
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    await interrupted()
    await expire(client, url)
    saved = await state(client, url, body)
    await asyncio.sleep(.3)
    stopped = await client.post(url.replace('/sessions/chat/', '/sessions/lab/') + '/turns/lost/stop')
    assert stopped.status_code == 200
    assert len(requests) == 1
    assert (await state(client, url, body))['active_ms'] == saved['active_ms']
