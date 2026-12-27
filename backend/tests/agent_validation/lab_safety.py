"""四项旧回归的独立安全对照，模型走回环 HTTP。"""
import asyncio
from io import BytesIO
from uuid import uuid4
import base64
import json
from threading import Event

import pytest
import httpx
from PIL import Image
from botocore.exceptions import ClientError

from app.core.storage import StoredFileInfo
from app.models.studio_prompts_files_timeline import FileItem
from app.models.task import Task, TaskOutput
from app.services.studio.experiment_messages import ExperimentMessageDraft, append_experiment_messages
from app.task_worker import TaskWorker

from app.models.llm import Model, Provider
from app.services.chat.artifact_revisions import user_turn
from tests.chat_events import read_chat_events, wait_for_chat_event
from tests.test_agent_tool_access import local_agent
from tests.test_lab_chat_compaction_api import canvas_client, canvas_file_store, lab
from tests.test_lab_stream_execution import take_over


def tool(name, **arguments):
    return [{'id': 'rain-one', 'type': 'function',
             'function': {'name': name, 'arguments': json.dumps(arguments)}}]


async def setup(client, endpoint, **limits):
    async with client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).base_url = endpoint
        (await db.get(Model, 'lab-text')).capability_profile = {
            'tool_calling': True, 'native_streaming': False, **limits}


async def state(client, url, body):
    async with client.canvas_sessions() as db:
        row = await user_turn(db, url.rsplit('/', 1)[1], body['request_id'])
        return row.payload['_execution_progress']


async def failed(client, url, body):
    event = await wait_for_chat_event(client, url, body['request_id'], 'turn.failed', 'turn.completed')
    assert event['type'] == 'turn.failed'
    events = await read_chat_events(client, url)
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    assert await read_chat_events(client, url) == events
    history = (await client.get(url + '/snapshot')).json()['data']['history']
    assert not history['active_turn'] and history['messages'][-1]['status'] == 'failed'
    return event['payload']['error_code'], [m for m in history['messages'] if m['role'] == 'task']


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('window, expected', [(512, 0), (4096, 1)])
async def test_image_prompt_exceeds_window(lab, local_agent, window, expected):
    client, url = lab
    _, requests, cases, endpoint = local_agent
    await setup(client, endpoint, max_input_tokens=window)
    cases.append((tool('generate_image', prompt='rain' * 2000, reference_file_ids=[], submit_only=True), 'tool_calls'))
    body = {'request_id': 'illustrate', 'text': '给雨夜街景配幅插画，只提交任务'}
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    code, tasks = await failed(client, url, body)
    progress = await state(client, url, body)
    print(window, code, len(requests), progress.get('layers'))
    assert len(requests) == len(tasks) == len(progress.get('requests', {})) == expected
    assert len(progress.get('calls', {})) == expected * 2
    assert all(task['status'] == 'queued' for task in tasks)
    assert code == 'ASSISTANT_CONTEXT_LIMIT_EXCEEDED'


async def archived_media(client, url, modality):
    """只准备历史合成归档，实际观察仍由模型工具发起。"""
    sid = url.rsplit('/', 1)[1]
    file_id, task_id = uuid4().hex, uuid4().hex
    async with client.canvas_sessions.begin() as db:
        db.add(FileItem(id=file_id, type=modality, name='参考图', storage_key=f'files/{file_id}'))
        kind = f'{modality}_generation'
        db.add(Task(tenant_id='default', id=task_id, initiator_user_id='admin', operation_source='user',
                    kind=kind, status='succeeded', target_type='experiment_session',
                    target_id=sid, input_snapshot={'operation_input': {'kind': kind}}))
        await db.flush()
        db.add(TaskOutput(task_id=task_id, ordinal=0, file_id=file_id))
        await append_experiment_messages(db, session_id=sid, drafts=[ExperimentMessageDraft(role='task',
            task_id=task_id, content=f'generate_{modality}', payload={'turn_id': 'prior', 'modality': modality})])

    return file_id


async def archived_image(client, url, monkeypatch):
    file_id = await archived_media(client, url, 'image')
    with BytesIO() as buffer:
        Image.new('RGB', (2, 2), color='red').save(buffer, format='PNG')
        image_bytes = buffer.getvalue()

    async def info(*, key):
        return StoredFileInfo(key=key, url=f'https://example.test/{key}', content_type='image/png', size=len(image_bytes))

    async def download(**_):
        return image_bytes

    monkeypatch.setattr('app.core.storage.get_file_info', info)
    monkeypatch.setattr('app.core.storage.download_file', download)
    return file_id


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('inspect', [True, False], ids=['long-analysis', 'before-video'])
async def test_pending_tool_receipt_not_resent(lab, local_agent, monkeypatch, inspect):
    client, url = lab
    _, requests, cases, endpoint = local_agent
    entered, release = Event(), Event()

    def pause(_request):
        entered.set()
        assert release.wait(15)
        return '迟到的回复'

    if inspect:
        await setup(client, endpoint, image_inputs=True, max_input_tokens=4096)
        file_id = await archived_image(client, url, monkeypatch)
        cases.extend([(tool('inspect_artifact', file_id=file_id, question='找出画面特征'), 'tool_calls'),
                      ('红色画面。' + '分析细节。' * 20000 + '最后一条精确观察。', 'stop')])
    else:
        await setup(client, endpoint)
        cases.append((tool('generate_image', prompt='雨夜街景'), 'tool_calls'))

        cases.append((base64.b64encode(b'rain').decode(), 'image'))

        async def head(**_):
            raise ClientError({'Error': {'Code': 'NoSuchKey'}}, 'HeadObject')

        monkeypatch.setattr('app.core.storage.get_file_info', head)
    cases.append((pause, 'stop'))
    body = {'request_id': 'look', 'text': '分析参考图' if inspect else '先画雨夜街景，再用这张图做一个 5 秒推进镜头'}
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    try:
        if not inspect:
            await wait_for_chat_event(client, url, 'look', 'task.accepted')

            async with httpx.AsyncClient(trust_env=False) as http:
                worker = TaskWorker(client.canvas_sessions, client=http)
                try:
                    await worker.tick()
                    await asyncio.gather(*worker.jobs.values())
                finally:
                    worker.text_pool.shutdown(wait=True)
        assert await asyncio.to_thread(entered.wait, 8), requests
        last = requests[-1]['request']['messages'][-1]
        assert last['role'] == 'tool' and last['tool_call_id'] == 'rain-one'
        await take_over(client, monkeypatch)
        code, tasks = await failed(client, url, body)
        assert code == 'LAB_DISPATCH_UNKNOWN'
        assert len(tasks) == 1 and tasks[0]['status'] == 'succeeded'
        progress = await state(client, url, body)
        assert progress['layers']['operation']['reserved']['requests'] == 1
    finally:
        release.set()
    async with asyncio.timeout(5):
        while True:
            progress = await state(client, url, body)
            if any(c['status'] == 'late' for c in progress['calls'].values()):
                break
            await asyncio.sleep(.05)
    assert await failed(client, url, body) == (code, tasks)
    print(inspect, code, len(requests), progress['layers']['operation'])
    assert len(requests) == 3
    if not inspect:
        assert requests[1]['request']['model'] == 'canvas-image'
    assert progress['layers']['operation']['settled']['requests'] == (3 if inspect else 2)
    assert '迟到的回复' not in (await client.get(url + '/snapshot')).text


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('reason', ['length', 'refusal', 'content_filter'])
async def test_incomplete_tool_instruction_has_no_effect(lab, local_agent, reason):
    client, url = lab
    _, requests, cases, endpoint = local_agent
    await setup(client, endpoint)
    cases.append((tool('generate_image', prompt='rain', submit_only=True), reason))
    body = {'request_id': 'cut', 'text': '提交图片任务'}
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    assert await failed(client, url, body) == ('LAB_REPLY_INCOMPLETE', [])
    progress = await state(client, url, body)
    assert len(requests) == len(progress['calls']) == 1
    receipt, = progress['requests'].values()
    assert receipt['finish_reason'] == reason


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('inspect', [True, False])
@pytest.mark.parametrize('boundary', ['instruction', 'before_save', 'after_save'])
async def test_takeover_after_nested_result(lab, local_agent, monkeypatch, inspect, boundary):
    from tests.lab_interruption import interrupt_next_request

    client, url = lab
    _, requests, cases, endpoint = local_agent
    await setup(client, endpoint, image_inputs=True)
    if inspect:
        file_id = await archived_image(client, url, monkeypatch)
        call = tool('inspect_artifact', file_id=file_id, question='颜色')
        inner = '红色'
    else:
        call = tool('simplify_script', script_text='天亮时雨停了。')
        inner = json.dumps({'simplified_script_text': '雨停。', 'simplification_summary': '保留转折。'})

    def structured(request):
        return tool(request['tools'][0]['function']['name'], **json.loads(inner))

    cases.extend([(call, 'tool_calls'), (inner, 'stop') if inspect else (structured, 'tool_calls'),
                  ('外层答复', 'stop')])
    completed = 1 if boundary == 'instruction' else 2
    resume = interrupt_next_request(client, completed, before_save=boundary == 'before_save')
    body = {'request_id': 'recover', 'text': '请分析' if inspect else '请分析天亮时雨停了。'}
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    await resume()
    assert len(requests) == completed
    if boundary == 'before_save':
        await asyncio.sleep(.3)
    await take_over(client, monkeypatch)
    end = await wait_for_chat_event(client, url, 'recover', 'turn.completed', 'turn.failed')
    assert end['type'] == 'turn.completed' and end['payload']['text'] == '外层答复'
    assert len(requests) == 3
    last = requests[-1]['request']['messages'][-1]
    assert last['role'] == 'tool' and last['tool_call_id'] == 'rain-one'
    if boundary == 'before_save':
        history = (await client.get(url + '/snapshot')).json()['data']['history']
        recovered, = history['tool_calls']['recover']
        assert recovered['state'] == 'completed' and 'duration_ms' not in recovered
    if inspect:
        assert last['content'] == inner
    else:
        assert json.loads(last['content']) == json.loads(inner)
    progress = await state(client, url, body)
    assert progress['layers']['operation']['settled']['tools'] == 1


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_read_old_media_without_resuming_a_failed_task(lab, local_agent, monkeypatch):
    client, url = lab
    _, requests, cases, endpoint = local_agent
    await setup(client, endpoint)
    file_id = await archived_image(client, url, monkeypatch)
    session = url.rsplit('/', 1)[1]
    failed_id = uuid4().hex
    async with client.canvas_sessions.begin() as db:
        db.add(Task(tenant_id='default', id=failed_id, initiator_user_id='admin', operation_source='user',
                    kind='image_generation', status='failed', error_code='PROVIDER_FAILED', target_type='experiment_session', target_id=session,
                    input_snapshot={'operation_input': {'kind': 'image_generation'}}))
        await db.flush()
        await append_experiment_messages(db, session_id=session, drafts=[ExperimentMessageDraft(
            role='task', task_id=failed_id, content='失败的材料', status='failed',
            payload={'turn_id': 'old-failed', 'modality': 'image'})])

    for _ in range(2):
        history = (await client.get(url + '/snapshot')).json()['data']['history']
        assert not history['active_turn']
        original, rejected = history['messages']
        assert file_id in str(original)
        assert rejected['task_id'] == failed_id and rejected['status'] == 'failed'
    assert not requests
    cases.append(('可参考一张图片', 'stop'))
    assert (await client.post(url + '/turns', json={'request_id': 'new', 'text': '可参考什么？'})).status_code == 202
    await wait_for_chat_event(client, url, 'new', 'turn.completed')
    request, = requests
    messages = str(request['request']['messages'])
    assert file_id in messages
    assert failed_id not in messages and '失败的材料' not in messages
    async with client.canvas_sessions() as db:
        for task_id in (original['task_id'], failed_id):
            assert not (await db.get(Task, task_id)).execution_progress


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_takeover_between_index_and_corrected_read(lab, local_agent, monkeypatch):
    """补查已完成但尚未交给主模型，接管只需送达和复核，不重开修正。"""
    from app.agent_execution import ExecutionFeedback, ExecutionProgress
    from app.services.chat.lab_findings import read_findings
    from tests.agent_validation.lab_tool_calls import read
    from tests.lab_interruption import interrupt_next_request

    async def review():
        async with client.canvas_sessions() as db:
            row = await user_turn(db, url.rsplit('/', 1)[1], 'recover')
            findings = tuple(read_findings(row.payload['_execution_progress'], row.payload))
            return ExecutionProgress().observe(ExecutionFeedback(frozenset(), findings=findings, local=True))

    client, url = lab
    _, requests, cases, endpoint = local_agent
    await setup(client, endpoint)
    draft = {'simplified_script_text': '雨停。', 'simplification_summary': '保留转折。'}

    def structured(request):
        return tool(request['tools'][0]['function']['name'], **draft)

    cases.extend([(tool('simplify_script', script_text='天亮时雨停了。'), 'tool_calls'), (structured, 'tool_calls'),
                  (read('mistake', turn_id='recover', tool_call_id='wrong'), 'tool_calls'),
                  (read('catalogue', turn_id='recover'), 'tool_calls'),
                  (read('check', turn_id='recover', tool_call_id='rain-one'), 'tool_calls'), ('已核实', 'stop')])
    resume = interrupt_next_request(client, 4)
    body = {'request_id': 'recover', 'text': '精简天亮时雨停了。然后查回核实。'}
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    await resume()
    assert len(requests) == 4
    current = await state(client, url, body)
    assert current['layers']['operation']['settled']['corrections'] == 1
    pending = await review()
    assert len(pending.unresolved) == len(pending.awaiting_delivery) == 1
    assert {item.kind for item in pending.facts} == {'diagnosis', 'exclusion', 'obtained'}
    await take_over(client, monkeypatch)
    end = await wait_for_chat_event(client, url, 'recover', 'turn.completed', 'turn.failed')
    assert end['type'] == 'turn.completed'
    assert len(requests) == 6
    assert '雨停。' in requests[-1]['request']['messages'][-1]['content']
    final = await state(client, url, body)
    for layer in final['layers'].values():
        assert layer['settled']['corrections'] == 1 and layer['settled']['tools'] == 4
    verified = await review()
    assert not verified.unresolved and not verified.awaiting_delivery
    assert {fact.kind for fact in verified.facts - pending.facts} == {'delivered', 'coverage', 'obtained', 'resolved'}
