"""Reset laboratory conversations through the shared HTTP session interface."""
import asyncio
import json
from io import BytesIO

import httpx
import pytest
from botocore.exceptions import ClientError
from PIL import Image

from app.core.storage import StoredFileInfo
from app.models.experiment_sessions import ExperimentSession
from app.models.llm import Model
from app.models.studio_prompts_files_timeline import FileItem
from app.models.task import Task, TaskOutput
from app.services.studio.experiment_messages import ExperimentMessageDraft, append_experiment_messages
from app.task_worker import TaskWorker
from tests.chat_events import read_chat_events, wait_for_chat_event
from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # pylint: disable=unused-import
from tests.test_lab_chat_compaction_api import is_compaction, lab, reply, send  # pylint: disable=unused-import


def generation(value):
    return {'X-Conversation-Generation': str(value)}


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_reset_retires_lab_history_and_uses_the_default_model(lab, monkeypatch):
    requests = []
    real_send = httpx.AsyncClient.send
    summary_started, release_summary = asyncio.Event(), asyncio.Event()
    compiling_during_reset = False

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await real_send(client, request, **kwargs)
        body = json.loads(request.content)
        requests.append(body)
        if is_compaction(body) and compiling_during_reset:
            summary_started.set()
            await release_summary.wait()
            return reply(request, body, '不能写入新对话的摘要')
        content = '应清除的历史摘要' if is_compaction(body) else f"答复 {body['messages'][-1]['content']}"
        return reply(request, body, content)

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    client, url = lab
    async with client.canvas_sessions.begin() as db:
        (await db.get(Model, 'canvas-text')).capability_profile = {
            'native_streaming': {'declaration': 'unsupported'}}
    for index in range(4):
        await send(lab, index, f'重置以前的对话{index}')
    assert (await client.post(url + '/compact')).json()['data'] is True
    await send(lab, 4, '更多旧会话内容')
    previous = (await client.get(url + '/snapshot')).json()['data']
    assert previous['history']['models']['text'] == 'lab-text'

    compiling_during_reset = True
    attempt = asyncio.create_task(client.post(url + '/compact', headers=generation(0)))
    try:
        await asyncio.wait_for(summary_started.wait(), timeout=5)
        result = await client.post(url + '/reset', headers=generation(0))
    finally:
        release_summary.set()
        retired = await asyncio.wait_for(attempt, timeout=5)
    assert retired.status_code == 409 and retired.json()['message'] == 'CHAT_COMPACTION_CHANGED'
    assert result.is_success, result.text
    new = result.json()['data']
    assert new['session_id'] == previous['session_id']
    assert new['conversation_generation'] == new['history']['conversation_generation'] == 1
    assert new['cursor'] > previous['cursor']
    assert 'reset' in new['capabilities']
    assert new['history']['models']['text'] == 'canvas-text'
    assert new['history']['messages'] == [] and new['history']['tool_calls'] == {}
    async with client.canvas_sessions() as db:
        session = await db.get(ExperimentSession, new['session_id'])
        retired, = session.compaction['retired'].values()
        assert retired['layers']['operation']['settled']['requests'] == 1
        call, = retired['calls'].values()
        assert call['status'] == 'late'
        assert '不能写入新对话的摘要' not in str(session.compaction)
    assert 'retired' not in str(new)
    assert new['history']['active_turn'] is None and new['history']['question'] is None
    assert (await client.get(url + '/snapshot')).json()['data'] == new
    event, = await read_chat_events(client, url, after=previous['cursor'])
    assert event['type'] == 'conversation.reset' and event['payload']['conversation_generation'] == 1
    assert (await read_chat_events(client, url))[0]['cursor'] == new['cursor']

    count = len(requests)
    stale = await client.post(url + '/turns', json={'request_id': 'turn-0', 'text': '重置以前的对话0'},
                              headers=generation(0))
    assert stale.status_code == 409 and stale.json()['message'] == 'CHAT_CONVERSATION_CHANGED'
    assert (await client.get(url + '/snapshot')).json()['data'] == new
    assert len(requests) == count
    session_id = new['session_id']
    model_url = f'/api/v1/studio/chat/sessions/lab/{session_id}/models'
    old_preference = await client.patch(model_url, json={'text': 'lab-text'}, headers=generation(0))
    assert old_preference.status_code == 409

    fresh = await client.post(url + '/turns', json={'request_id': 'new', 'text': '全新的消息'}, headers=generation(1))
    assert fresh.status_code == 202, fresh.text
    terminal = await wait_for_chat_event(client, url, 'new', 'turn.completed', 'turn.failed', after=new['cursor'])
    assert terminal['type'] == 'turn.completed'
    assert requests[-1]['model'] == 'canvas-text'
    assert [m['content'] for m in requests[-1]['messages'] if m['role'] != 'system'] == ['全新的消息']

    updated = (await client.get(url + '/snapshot')).json()['data']
    legacy_url = f'/api/v1/studio/experiment-sessions/{session_id}/messages'
    for headers in (generation(0), {}):
        stale_clear = await client.delete(legacy_url, headers=headers)
        assert stale_clear.status_code == 409 and stale_clear.json()['message'] == 'CHAT_CONVERSATION_CHANGED'
        assert (await client.get(url + '/snapshot')).json()['data'] == updated
    assert (await client.delete(legacy_url, headers=generation(1))).is_success
    cleared = (await client.get(url + '/snapshot')).json()['data']
    assert cleared['conversation_generation'] == 2 and cleared['history']['messages'] == []


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_reset_requires_stop_for_a_live_reply_and_discards_the_late_result(lab, monkeypatch):
    client, url = lab
    entered, release, replied = asyncio.Event(), asyncio.Event(), asyncio.Event()
    real_send = httpx.AsyncClient.send

    async def respond(http, request, **kwargs):
        if request.url.host != 'example.test':
            return await real_send(http, request, **kwargs)
        body = json.loads(request.content)
        content = body['messages'][-1]['content']
        if content == '等待旧回复':
            entered.set()
            await release.wait()
            replied.set()
            return reply(request, body, '迟到的旧回复')
        return reply(request, body, '新回复')

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    async with client.canvas_sessions.begin() as db:
        (await db.get(Model, 'canvas-text')).capability_profile = {
            'native_streaming': {'declaration': 'unsupported'}}
    body = {'request_id': 'same-id', 'text': '等待旧回复'}
    result = await client.post(url + '/turns', json=body, headers=generation(0))
    assert result.status_code == 202, result.text
    try:
        await asyncio.wait_for(entered.wait(), timeout=5)
        blocked = await client.post(url + '/reset')
        assert blocked.status_code == 409 and blocked.json()['message'] == 'LAB_CHAT_REPLY_ACTIVE'
        assert (await client.get(url + '/snapshot')).json()['data']['history']['active_turn'] == 'same-id'
        stop_url = url.replace('/sessions/chat/', '/sessions/lab/') + '/turns/same-id/stop'
        stopped = await client.post(stop_url)
        assert stopped.is_success, stopped.text
        reset = await client.post(url + '/reset')
        assert reset.is_success, reset.text
        assert (await client.post(stop_url, headers=generation(0))).status_code == 409
    finally:
        release.set()
    await asyncio.wait_for(replied.wait(), timeout=5)
    cursor = reset.json()['data']['cursor']
    fresh = await client.post(url + '/turns', json={**body, 'text': '等待新回复'}, headers=generation(1))
    assert fresh.status_code == 202, fresh.text
    await wait_for_chat_event(client, url, 'same-id', 'turn.completed', after=cursor)
    events = await read_chat_events(client, url)
    assert [event['type'] for event in events] == ['conversation.reset', 'turn.accepted', 'turn.completed']
    assert events[-1]['payload']['text'] == '新回复'


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_reset_waits_for_independent_media_then_discards_only_chat_context(lab, monkeypatch):
    client, url = lab
    session_id = url.rsplit('/', 1)[-1]
    profile = {'tool_calling': {'declaration': 'supported'}, 'native_streaming': {'declaration': 'unsupported'}}
    async with client.canvas_sessions.begin() as db:
        for model_id in ('canvas-text', 'lab-text'):
            (await db.get(Model, model_id)).capability_profile = profile
        db.add(FileItem(id='prior-file', type='image', name='已有资料', storage_key='prior.png'))
        db.add(Task(initiator_user_id="admin", tenant_id="default", id='prior-task', kind='image_generation', status='succeeded', target_type='experiment_session',
                    target_id=session_id, input_snapshot={'model_id': 'canvas-image', 'execution_prompt': '旧图基础'}))
        await db.flush()
        db.add(TaskOutput(task_id='prior-task', ordinal=0, file_id='prior-file'))
        await append_experiment_messages(db, session_id=session_id, drafts=[ExperimentMessageDraft(
            role='task', task_id='prior-task', content='generate_image',
            payload={'turn_id': 'old', 'modality': 'image'})])
    seen = []
    real_send = httpx.AsyncClient.send

    async def respond(http, request, **kwargs):
        if request.url.host != 'example.test' or 'chat/completions' not in request.url.path:
            return await real_send(http, request, **kwargs)
        body = json.loads(request.content)
        seen.append(body)
        last = body['messages'][-1]
        if last['role'] == 'tool':
            if last['tool_call_id'] == 'generate':
                return reply(request, body, '答复 生成新资料')
            return reply(request, body, '答复 查看旧回执')
        if last['content'] == '生成新资料':
            return reply(request, body, call=('generate', 'generate_image', {'prompt': '曾经的生成提示词', 'submit_only': True}))
        if last['content'] == '修订以前的图片':
            return reply(request, body, call=('choose', 'revise_artifact', {'modality': 'image', 'changes': {}}))
        if last['content'] == '查看旧回执':
            return reply(request, body, call=('past', 'read_tool_result', {
                'turn_id': 'turn-0', 'tool_call_id': 'generate'}))
        return reply(request, body, '已经收到所选素材')

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    await send(lab, 0, '生成新资料')
    blocked = await client.post(url + '/reset')
    assert blocked.status_code == 409 and blocked.json()['message'] == 'LAB_CHAT_TASK_BUSY'
    queued = (await client.get(url + '/snapshot')).json()['data']['history']['messages']
    task, = [row['media_receipt'] for row in queued if row.get('task_id') and row['task_id'] != 'prior-task']
    assert task['status'] == 'queued'

    async def head(**_):
        raise ClientError({'Error': {'Code': 'NoSuchKey'}}, 'HeadObject')

    monkeypatch.setattr('app.core.storage.get_file_info', head)
    generating, finish_generation = asyncio.Event(), asyncio.Event()

    async def generate(_):
        generating.set()
        await finish_generation.wait()
        return httpx.Response(200, json={'data': [{'b64_json': 'YQ=='}]})

    transport = httpx.MockTransport(generate)
    async with httpx.AsyncClient(transport=transport) as http:
        worker = TaskWorker(client.canvas_sessions, client=http)
        try:
            await worker.tick()
            await asyncio.wait_for(generating.wait(), timeout=5)
            blocked = await client.post(url + '/reset')
            assert blocked.status_code == 409 and blocked.json()['message'] == 'LAB_CHAT_TASK_BUSY'
            running = await client.get(f"/api/v1/film/tasks/{task['task_id']}/status")
            assert running.json()['data']['status'] == 'running'
        finally:
            finish_generation.set()
            await asyncio.gather(*list(worker.jobs.values()))
            worker.text_pool.shutdown(wait=True)
    completed = await wait_for_chat_event(client, url, 'turn-0', 'artifact.created')
    archived, = completed['payload']['artifacts']
    file_id = archived['file_id']
    choice = await client.post(url + '/turns', json={'request_id': 'paused', 'text': '修订以前的图片'})
    assert choice.status_code == 202, choice.text
    await wait_for_chat_event(client, url, 'paused', 'question.asked')
    before = (await client.get(url + '/snapshot')).json()['data']
    assert before['history']['active_turn'] == 'paused'
    assert {item['file_id'] for item in before['history']['question']['options']} == {'prior-file', file_id}

    result = await client.post(url + '/reset')
    assert result.is_success, result.text
    assert result.json()['data']['history']['messages'] == []
    answer = {'question_id': 'choose', 'file_id': file_id}
    stale = await client.post(url + '/turns/paused/answer', headers=generation(0), json=answer)
    assert stale.status_code == 409 and stale.json()['message'] == 'CHAT_CONVERSATION_CHANGED'
    expired = await client.post(url + '/turns/paused/answer', headers=generation(1), json=answer)
    assert expired.status_code == 404
    assert (await client.get(f"/api/v1/film/tasks/{task['task_id']}/result")).is_success
    assert (await client.get(f'/api/v1/studio/files/{file_id}')).is_success
    new = await client.post(url + '/turns', json={'request_id': 'lookup', 'text': '查看旧回执'}, headers=generation(1))
    assert new.status_code == 202, new.text
    await wait_for_chat_event(client, url, 'lookup', 'turn.completed')
    request, reread = seen[-2:]
    assert [item['content'] for item in request['messages'] if item['role'] != 'system'] == ['查看旧回执']
    assert file_id not in json.dumps(request)
    assert json.loads(reread['messages'][-1]['content'])['status'] == 'unavailable'

    async with client.canvas_sessions.begin() as db:
        model = await db.get(Model, 'canvas-text')
        model.capability_profile = {**profile, 'image_inputs': {'declaration': 'supported'}}
    image = BytesIO()
    Image.new('RGB', (4, 4)).save(image, 'PNG')

    async def image_info(*, key):
        return StoredFileInfo(key=key, url=f'https://example.test/{key}', content_type='image/png', size=len(image.getvalue()))

    async def image_bytes(**_):
        return image.getvalue()

    monkeypatch.setattr('app.core.storage.get_file_info', image_info)
    monkeypatch.setattr('app.core.storage.download_file', image_bytes)
    explicit = await client.post(url + '/turns', headers=generation(1), json={
        'request_id': 'explicit', 'text': '查看我现在添加的素材', 'file_ids': [file_id]})
    assert explicit.status_code == 202, explicit.text
    await wait_for_chat_event(client, url, 'explicit', 'turn.completed')
    assert 'Attachment file IDs: ' + file_id in json.dumps(seen[-1])
