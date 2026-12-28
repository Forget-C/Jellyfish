"""同一聊天入口在受理至首段间中断，核对回执、重领及消耗。"""
import pytest

from app.models.llm import Model
from tests.agent_validation.lab_safety import setup, state
from tests.chat_events import read_chat_events, wait_for_chat_event
from tests.lab_interruption import interrupt_next_request
from tests.test_lab_chat_compaction_api import canvas_client, canvas_file_store, lab
from tests.test_lab_stream_execution import segments, take_over


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('phase', ['accepted', 'unsent', 'unknown', 'empty', 'partial'])
async def test_interrupted_turn_reopens_once(lab, segments, monkeypatch, phase):
    client, url = lab
    server, requests, release = segments
    server.reason = 'stop' if phase == 'accepted' else phase
    release.set()
    await setup(client, f'http://127.0.0.1:{server.server_port}/v1', native_streaming=True)
    if phase == 'unsent':
        async with client.canvas_sessions.begin() as db:
            (await db.get(Model, 'lab-text')).params = {'default_headers': {'X-Local': '雨'}}
    if phase == 'accepted':
        resume = interrupt_next_request(client, 0)
    body = {'request_id': phase, 'text': '天气'}
    receipt = await client.post(url + '/turns', json=body)
    assert receipt.status_code == 202
    if phase == 'accepted':
        await resume()
        assert not requests
        await take_over(client, monkeypatch)
    end = await wait_for_chat_event(client, url, phase, 'turn.completed', 'turn.failed')
    progress = await state(client, url, body)
    call, = progress['calls'].values()
    print(phase, call['ref']['owner'], call['status'], call['reserved'], call['settled'])
    assert call['status'] == {'accepted': 'success', 'empty': 'sent'}.get(phase, phase)
    events = await read_chat_events(client, url)
    await take_over(client, monkeypatch)
    assert (await client.post(url + '/turns', json=body)).json() == receipt.json()
    assert await read_chat_events(client, url) == events
    assert await state(client, url, body) == progress
    assert len(requests) == int(phase != 'unsent')
    history = (await client.get(url + '/snapshot')).json()['data']['history']
    assert not history['active_turn']
    assert not any(message['role'] == 'task' for message in history['messages'])
    saved = history['messages'][-1]
    if phase == 'accepted':
        assert end['type'] == 'turn.completed' and saved['content'] == '阵' + '雨' * 256
        assert call['usage']['estimated_output'] == 771
    else:
        assert end['type'] == 'turn.failed' and saved['status'] == 'failed'
        assert saved['content'] == end['payload']['text'] == ('阵' if phase == 'partial' else '')
        assert call['usage']['output'] is None and call['usage']['estimated_output'] is None
    for layer in progress['layers'].values():
        assert layer['reserved'].get('requests', 0) == int(phase == 'unknown')
        assert layer['settled'].get('requests', 0) == int(phase not in ('unsent', 'unknown'))
        for unit in ('input', 'output'):
            assert layer['reserved'].get(unit, 0) == call['reserved'].get(unit, 0)
            assert (layer['reserved'].get(unit, 0) > 0) == (phase in ('unknown', 'empty', 'partial'))
            assert (layer['settled'].get(unit, 0) > 0) == (phase == 'accepted')
