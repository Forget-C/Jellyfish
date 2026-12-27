"""由实际 Worker 归档图片，解读后在送达前中断，再从下一轮核实原稿。"""
import asyncio
import base64
from io import BytesIO
import json

import httpx
from PIL import Image
import pytest
from sqlalchemy import select

from app.models.task import TaskOutput

from app.task_worker import TaskWorker
from tests.agent_validation.lab_chain import delayed_archive
from tests.agent_validation.lab_safety import setup, state, tool
from tests.agent_validation.lab_tool_calls import read
from tests.chat_events import read_chat_events, wait_for_chat_event
from tests.lab_interruption import interrupt_next_request
from tests.test_agent_tool_access import local_agent
from tests.test_lab_chat_compaction_api import canvas_client, canvas_file_store, lab
from tests.test_lab_stream_execution import take_over


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('long', [False, True])
async def test_read_archived_observation_after_recovery(lab, local_agent, monkeypatch, tmp_path, long):
    client, url = lab
    _, receipts, cases, endpoint = local_agent
    await setup(client, endpoint, image_inputs=True)
    _, release = delayed_archive(monkeypatch, tmp_path)
    release.set()
    image = BytesIO()
    Image.new('RGB', (32, 32), 'blue').save(image, 'PNG')
    encoded = base64.b64encode(image.getvalue()).decode()
    cases.extend([(tool('generate_image', prompt='sea', submit_only=True), 'tool_calls'),
                  ('已受理', 'stop'), (encoded, 'image')])
    submit = {'request_id': 'photo', 'text': '只提交海面图片'}
    assert (await client.post(url + '/turns', json=submit)).status_code == 202
    await wait_for_chat_event(client, url, 'photo', 'turn.completed')
    async with httpx.AsyncClient(trust_env=False) as http:
        worker = TaskWorker(client.canvas_sessions, client=http)
        try:
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
        finally:
            worker.text_pool.shutdown(wait=True)
    history = (await client.get(url + '/snapshot')).json()['data']['history']
    card, = [m for m in history['messages'] if m['role'] == 'task']
    assert card['status'] == 'succeeded'
    file_id = card['media_receipt']['artifacts'][0]['file_id']
    assert (await client.get('/api/v1/studio/files/' + file_id + '/download')).content == image.getvalue()

    prefix = '画面细节。' * 5000 if long else ''
    observation = prefix + '左下角蓝色'
    cases.extend([(tool('inspect_artifact', file_id=file_id, question='颜色'), 'tool_calls'),
                  (observation, 'stop'), ('已核实颜色', 'stop')])
    resume = interrupt_next_request(client, 2)
    look = {'request_id': 'look', 'text': '解读刚才的图片'}
    assert (await client.post(url + '/turns', json=look)).status_code == 202
    await resume()
    assert len(receipts) == 5 and encoded in str(receipts[-1]['request'])
    await take_over(client, monkeypatch)
    await wait_for_chat_event(client, url, 'look', 'turn.completed')
    assert len(receipts) == 6
    result = receipts[-1]['request']['messages'][-1]
    ref = {'turn_id': 'look', 'tool_call_id': result['tool_call_id']}
    if long:
        assert json.loads(result['content'])['result_reference'] == ref
        assert '左下角蓝色' not in result['content']
    else:
        assert result['content'] == observation
    assert (await state(client, url, look))['layers']['operation']['settled']['tools'] == 1

    cases.extend([(read('tail', **ref, file_id=file_id, offset=len(prefix)), 'tool_calls'), ('已复查', 'stop')])
    body = {'request_id': 'check', 'text': '查回精确观察'}
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    await wait_for_chat_event(client, url, 'check', 'turn.completed')
    page = json.loads(receipts[-1]['request']['messages'][-1]['content'])
    assert page['content'] == '左下角蓝色' and page['next_offset'] is None
    events = await read_chat_events(client, url)
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    assert await read_chat_events(client, url) == events and len(receipts) == 8
    assert sum(e['type'] == 'task.accepted' for e in events) == 1
    assert '左下角蓝色' not in str(events) + (await client.get(url + '/snapshot')).text

    async with client.canvas_sessions.begin() as db:
        await db.delete(await db.scalar(select(TaskOutput).where(TaskOutput.file_id == file_id)))
    retry = read('again', **ref, offset=len(prefix)) + read('list', turn_id='look')
    cases.extend([(retry, 'tool_calls'), ('已失效', 'stop')])
    assert (await client.post(url + '/turns', json=dict(body, request_id='withdrawn'))).status_code == 202
    await wait_for_chat_event(client, url, 'withdrawn', 'turn.completed', 'turn.failed')
    assert len(receipts) == 10 and '左下角蓝色' not in str(receipts[8:])
    outputs = {m['tool_call_id']: json.loads(m['content']) for m in receipts[-1]['request']['messages']
               if m['role'] == 'tool'}
    assert outputs['again']['status'] == 'unavailable' and outputs['list']['results'] == []
