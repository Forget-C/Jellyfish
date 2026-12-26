"""M-07。原轮次和首任务终结后的回执重放与关联预占。"""
import asyncio
import base64
from dataclasses import replace
from io import BytesIO
import json

from fastapi import HTTPException
import httpx
from PIL import Image
from pydantic import TypeAdapter
import pytest
from sqlalchemy import func, select, text

from app.agent_execution import CallRef
from app.core.contracts.model_provider import ProviderChatResult
from app.core.integrations.media_provider import ProviderDataError
from app.models.studio import Chapter
from app.models.task import Task
from app.services.chat.lab_access import reply_receipt
from app.services.task_service import TaskService
from app.task_worker import TaskWorker
from tests.agent_validation.lab_background import _submit
from tests.agent_validation.lab_chain import delayed_archive
from tests.agent_validation.lab_mysql_submission import cards
from tests.agent_validation.lab_safety import setup, state, tool
from tests.chat_events import read_chat_events, wait_for_chat_event
from tests.simplification_baseline import RESULT, TEXT
from tests.test_agent_tool_access import local_agent
from tests.test_lab_chat_compaction_api import canvas_client, canvas_file_store, lab


def original_ref(progress):
    call, = progress['calls'].values()
    return TypeAdapter(CallRef).validate_python(call['ref'])


async def task_progress(client, task_id):
    async with client.canvas_sessions() as db:
        return (await db.get(Task, task_id)).execution_progress


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-mysql'], indirect=True)
async def test_terminal_receipts(lab, local_agent, monkeypatch, tmp_path):
    client, url = lab
    identity, receipts, cases, endpoint = local_agent
    await setup(client, endpoint)
    cases.extend([(_submit(TEXT), 'tool_calls'), ('已受理', 'stop'), (json.dumps(RESULT), 'stop')])
    body = {'request_id': 'submit', 'text': '提交后台精简\n' + TEXT}
    accepted = (await client.post(url + '/turns', json=body)).raise_for_status().json()['data']
    await wait_for_chat_event(client, url, 'submit', 'turn.completed')
    await deliver(client, identity)
    card, = await cards(client, url)
    task_id = card['task_id']
    path = '/api/v1/film/tasks/' + task_id + '/result'
    original = (await client.get(path)).raise_for_status().json()['data']
    assert original['status'] == 'succeeded' and original['result'] == RESULT
    assert len(receipts) == 3 and TEXT in str(receipts[-1]['request'])
    _, release = delayed_archive(monkeypatch, tmp_path / 'files')
    release.set()
    image = BytesIO()
    Image.new('RGB', (8, 8), 'blue').save(image, format='PNG')
    cases.extend([(tool('generate_image', prompt='rain', submit_only=True), 'tool_calls'),
                  ('已提交图片', 'stop'), (base64.b64encode(image.getvalue()).decode(), 'image')])
    image_request = {'request_id': 'image', 'text': '/imagegen 雨景，只提交'}
    (await client.post(url + '/turns', json=image_request)).raise_for_status()
    await wait_for_chat_event(client, url, 'image', 'turn.completed')
    await deliver(client, identity)
    first, archived = await cards(client, url)
    artifact, = archived['media_receipt']['artifacts']
    download = '/api/v1/studio/files/' + artifact['file_id'] + '/download'
    assert first == card and (await client.get(download)).content == image.getvalue()
    events = await read_chat_events(client, url)
    ref = original_ref(await task_progress(client, task_id))
    usage = report(5)
    # 两个独立连接均已读取原终态，先交回可信实报，再从先读的连接交回矛盾值。
    async with client.canvas_sessions() as old, old.begin():
        prior = await old.get(Task, task_id)
        async with client.canvas_sessions() as db, db.begin():
            connection = select(Task.id, func.connection_id()).where(Task.id == task_id)
            assert (await old.execute(connection)).one() != (await db.execute(connection)).one()
            active, _ = await TaskService(db).record_model_response(task_id, ref, usage, keep_text=True)
            assert not active
        assert prior.status == 'succeeded'
        with pytest.raises(ProviderDataError, match='conflict'):
            await TaskService(old).record_model_response(
                task_id, ref, ProviderChatResult([], {'completion_tokens': 6}), keep_text=True)
    settled = await task_progress(client, task_id)
    for layer in settled['layers'].values():
        assert layer['settled']['output'] == 5 and layer['settled']['input'] == 19
        assert layer['settled']['requests'] == 1 and not any(layer['reserved'].values())
    async with client.canvas_sessions() as db, db.begin():
        await TaskService(db).record_model_response(task_id, ref, usage, keep_text=True)
    assert await task_progress(client, task_id) == settled
    assert (await client.post(url + '/turns', json=body)).json()['data'] == accepted
    assert (await client.get(path)).json()['data'] == original
    assert await cards(client, url) == [card, archived]
    assert await read_chat_events(client, url) == events
    assert len(receipts) == 6
    for before in (True, False):
        await linked_turn(client, url, local_agent, before)
        await linked_task(client, local_agent, before)
    assert await cards(client, url) == [card, archived]
    assert (await client.get(path)).json()['data'] == original
    assert (await client.get(download)).content == image.getvalue()
    assert len(receipts) == 14


async def deliver(client, identity):
    async with httpx.AsyncClient(trust_env=False) as http:
        worker = TaskWorker(client.canvas_sessions, client=http, identity_provider=identity)
        try:
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
        finally:
            worker.text_pool.shutdown(wait=True)


def report(output):
    return ProviderChatResult([], {'prompt_tokens': 19, 'completion_tokens': output})


async def linked_turn(client, url, local_agent, before):
    _, receipts, cases, _ = local_agent
    key = f'root-{before}'
    root = {'request_id': key, 'text': '描述天气' + key}
    child = {**root, 'request_id': key + '-next', 'operation_link': {'turn_id': key, 'intent': 'continue'}}
    blocked = {**child, 'request_id': key + '-again'}
    cases.extend([('雨停了', 'stop'), ('', 'unknown')])
    count = len(receipts)
    accepted = (await client.post(url + '/turns', json=root)).raise_for_status().json()['data']
    await wait_for_chat_event(client, url, key, 'turn.completed')
    async with client.canvas_sessions.kw['bind'].begin() as db:
        await db.execute(text("""UPDATE experiment_messages SET payload=json_set(payload,
            '$._execution_progress.layers.operation.limits.requests',2)
            WHERE session_id=:session AND role='user' AND payload->>'$.turn_id'=:turn"""),
            {'session': url.rsplit('/', 1)[1], 'turn': key})
    ref = original_ref(await state(client, url, root))
    async with client.canvas_sessions() as db:
        access = db.access

    async def settle(current, turn, amount):
        receive = reply_receipt(access, url.rsplit('/', 1)[1], turn, current, nested=None, outputs={})
        # 已终结的轮次虽可补用量，但拒绝继续采用正文。
        with pytest.raises(HTTPException) as error:
            await receive(report(amount))
        assert error.value.status_code == 409

    if before:
        await settle(ref, key, 5)
    (await client.post(url + '/turns', json=child)).raise_for_status()
    await wait_for_chat_event(client, url, child['request_id'], 'turn.failed')
    snapshot = (await client.get(url + '/snapshot')).json()['data']
    events = await read_chat_events(client, url)
    # 公开消息的 updated_at 仅精确到秒。让补报跨过时间边界，避免误判快照不变。
    await asyncio.sleep(1.05)
    held = (await state(client, url, root))['layers']['operation']['reserved']
    assert held['requests'] == 1 and held['output'] > 0
    pending = original_ref(await state(client, url, child))
    with pytest.raises(ProviderDataError, match='unmatched'):
        await settle(pending, key, 5)
    await asyncio.gather(settle(ref, key, 5), settle(ref, key, 5))
    with pytest.raises(ProviderDataError, match='conflict'):
        await settle(ref, key, 6)
    operation = (await state(client, url, root))['layers']['operation']
    assert operation['settled']['output'] == 5 and operation['reserved'] == held
    assert (await client.post(url + '/turns', json=blocked)).status_code == 409
    await settle(pending, child['request_id'], 7)
    await settle(pending, child['request_id'], 7)
    completed = (await state(client, url, root))['layers']
    assert completed['task']['settled']['output'] == 5
    assert completed['operation']['settled']['output'] == 12
    assert completed['operation']['settled']['requests'] == 2
    assert not any(completed['operation']['reserved'].values())
    assert (await client.post(url + '/turns', json=root)).json()['data'] == accepted
    assert await read_chat_events(client, url) == events
    assert (await client.get(url + '/snapshot')).json()['data'] == snapshot
    (await client.post(url + '/turns', json=blocked)).raise_for_status()
    await wait_for_chat_event(client, url, blocked['request_id'], 'turn.failed')
    assert (await state(client, url, root))['layers']['operation']['settled']['requests'] == 2
    assert len(receipts) == count + 2
    print(key, completed['operation']['settled'])


async def linked_task(client, local_agent, before):
    # 实验室没有后台任务关联重试命令，用同一精简执行器已有的公开重试入口验证首任务累计。
    identity, receipts, cases, _ = local_agent
    chapter = f'chapter-{before}'
    async with client.canvas_sessions.begin() as db:
        db.add(Chapter(id=chapter, project_id='p', index=1 + int(before), title='迟报', raw_text=''))
    count = len(receipts)
    cases.extend([(json.dumps(RESULT), 'stop'), ('', 'unknown')])
    body = {'chapter_id': chapter, 'script_text': TEXT, 'request_id': chapter}
    posted = await client.post('/api/v1/text/simplification/tasks', json=body)
    root = posted.raise_for_status().json()['data']['task_id']
    await deliver(client, identity)
    path = '/api/v1/film/tasks/' + root + '/result'
    original = (await client.get(path)).json()['data']
    assert original['status'] == 'succeeded' and original['result'] == RESULT
    async with client.canvas_sessions.kw['bind'].begin() as db:
        await db.execute(text("""UPDATE tasks SET execution_progress=json_set(execution_progress,
            '$.layers.operation.limits.requests',2) WHERE id=:root"""), {'root': root})
    ref = original_ref(await task_progress(client, root))

    async def settle(task_id, current, output):
        async with client.canvas_sessions() as db, db.begin():
            active, _ = await TaskService(db).record_model_response(task_id, current, report(output), keep_text=True)
            assert not active

    if before:
        await settle(root, ref, 5)
    retry = f'/api/v1/studio/chapters/{chapter}/simplification/tasks/{root}/retry'
    child = (await client.post(retry, json={'request_id': 'second'})).raise_for_status().json()['data']['task_id']
    await deliver(client, identity)
    failed = '/api/v1/film/tasks/' + child + '/result'
    frozen = (await client.get(failed)).json()['data']
    assert frozen['status'] == 'failed'
    pending = original_ref(await task_progress(client, child))
    held = (await task_progress(client, root))['layers']['operation']['reserved']
    assert held['requests'] == 1 and held['output'] > 0
    with pytest.raises(ProviderDataError, match='unmatched'):
        await settle(child, replace(pending, owner='other'), 7)
    await asyncio.gather(settle(root, ref, 5), settle(root, ref, 5))
    layer = (await task_progress(client, root))['layers']['operation']
    assert layer['reserved'] == held and layer['settled']['output'] == 5
    assert (await client.post(retry, json={'request_id': 'blocked'})).status_code == 409
    await asyncio.gather(settle(child, pending, 7), settle(child, pending, 7))
    layers = (await task_progress(client, root))['layers']
    assert layers['task']['settled']['output'] == 5
    assert layers['operation']['settled']['output'] == 12
    assert layers['operation']['settled']['requests'] == 2
    assert not any(layers['operation']['reserved'].values())
    assert (await client.get(path)).json()['data'] == original
    assert (await client.get(failed)).json()['data'] == frozen
    again = (await client.post(retry, json={'request_id': 'blocked'})).raise_for_status().json()['data']['task_id']
    await deliver(client, identity)
    denied = await client.get('/api/v1/film/tasks/' + again + '/result')
    assert denied.json()['data']['status'] == 'failed'
    assert (await task_progress(client, root))['layers'] == layers
    assert len(receipts) == count + 2
    print(root, child, layers['operation']['settled'])
