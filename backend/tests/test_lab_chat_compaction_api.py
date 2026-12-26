"""Exercise the laboratory compaction command and actual model input through HTTP."""
import asyncio
import json

import httpx
import pytest
import pytest_asyncio
from botocore.exceptions import ClientError

from app.models.llm import Model, ModelSettings, Provider
from app.task_worker import TaskWorker
from tests.chat_events import read_chat_events, wait_for_chat_event
from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # pylint: disable=unused-import


@pytest_asyncio.fixture
async def lab(canvas_client):
    async with canvas_client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).api_key = 'local-test-key'
        db.add(ModelSettings(id=1, default_text_model_id='canvas-text', default_image_model_id='canvas-image'))
        db.add(Model(id='lab-text', name='selected-lab-text', provider_id='canvas-provider', category='text',
                     capability_profile={'native_streaming': {'declaration': 'unsupported'}}))
    base = '/api/v1/studio'
    created = await canvas_client.post(base + '/experiment-sessions', json={'lab_type': 'chat'})
    session_id = created.json()['data']['id']
    models = await canvas_client.patch(f'{base}/chat/sessions/lab/{session_id}/models', json={'text': 'lab-text'})
    assert models.is_success, models.text
    return canvas_client, f'{base}/chat/sessions/chat/{session_id}'


async def send(lab, index, content):
    client, url = lab
    turn_id = f'turn-{index}'
    admission = await client.post(url + '/turns', json={'request_id': turn_id, 'text': content})
    assert admission.status_code == 202, admission.text
    terminal = await wait_for_chat_event(client, url, turn_id, 'turn.completed', 'turn.failed')
    assert terminal['type'] == 'turn.completed', terminal
    assert terminal['payload']['text'] == f'答复 {content}'


def reply(request, body, content=None, *, call=None):
    message = {'role': 'assistant', 'content': content}
    if call:
        call_id, name, arguments = call
        message['tool_calls'] = [{'id': call_id, 'type': 'function',
                                  'function': {'name': name, 'arguments': json.dumps(arguments)}}]
    return httpx.Response(200, request=request, json={
        'id': 'reply', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
        'choices': [{'index': 0, 'finish_reason': 'tool_calls' if call else 'stop', 'message': message}],
    })


def is_compaction(body):
    return body['messages'][0]['content'].startswith('压缩较早的对话')


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_compacts_only_older_turns_and_preserves_original_chat(lab, monkeypatch):
    requests = []
    real_send = httpx.AsyncClient.send

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await real_send(client, request, **kwargs)
        body = json.loads(request.content)
        requests.append(body)
        if is_compaction(body):
            session_url = '/api/v1/studio/experiment-sessions/' + lab[1].rsplit('/', 1)[1]
            removed = await lab[0].delete(session_url)
            assert removed.status_code == 409 and 'CHAT_COMPACTION_BUSY' in removed.text
        content = '早期生成要求摘要' if is_compaction(body) else f"答复 {body['messages'][-1]['content']}"
        return reply(request, body, content)

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    client, url = lab
    originals = ['保留最初光照方案', '讨论镜头一', '讨论镜头二', '讨论镜头三']
    for index, content in enumerate(originals):
        await send(lab, index, content)

    result = await client.post(url + '/compact')
    assert result.is_success, result.text
    assert result.json()['data'] is True
    request = requests[-1]
    assert request['model'] == 'selected-lab-text'
    assert not request.get('tools')
    material = json.dumps(request['messages'], ensure_ascii=False)
    assert '保留最初光照方案' in material
    assert not any(content in material for content in originals[1:])

    snapshot = (await client.get(url + '/snapshot')).json()['data']
    assert 'compact' in snapshot['capabilities']
    assert [m['content'] for m in snapshot['history']['messages'] if m['role'] == 'user'] == originals

    # 将当前可信成员暂时切到本租户的另一用户，旧游标不能恢复私稿或沿用摘要。
    from app.api.identity import current_principal
    from app.core.identity import Principal, TenantMembership, UserIdentity
    from app.main import app
    peer = Principal(user=UserIdentity(user_id='peer', display_name='Peer'),
                     membership=TenantMembership(tenant_id='default', is_tenant_admin=False))
    with monkeypatch.context() as overrides:
        overrides.setitem(app.dependency_overrides, current_principal, lambda: peer)
        calls = len(requests)
        assert (await client.get(url + '/snapshot')).status_code == 404
        assert (await client.get(url + '/events', params={'after': snapshot['cursor'], 'follow': False})).status_code == 404
        assert (await client.post(url + '/turns', json={'request_id': 'turn-4', 'text': '继续规划'})).status_code == 404
        assert (await client.post(url + '/compact')).status_code == 404
        assert len(requests) == calls
    await send(lab, 4, '继续规划')
    messages = requests[-1]['messages']
    model_input = json.dumps(messages, ensure_ascii=False)
    assert '早期生成要求摘要' in model_input
    assert originals[0] not in model_input
    assert [(m['role'], m['content']) for m in messages[-7:]] == [
        ('user', '讨论镜头一'), ('assistant', '答复 讨论镜头一'),
        ('user', '讨论镜头二'), ('assistant', '答复 讨论镜头二'),
        ('user', '讨论镜头三'), ('assistant', '答复 讨论镜头三'),
        ('user', '继续规划'),
    ]

    assert (await client.post(url + '/compact')).json()['data'] is True
    material = json.dumps(requests[-1]['messages'], ensure_ascii=False)
    assert '早期生成要求摘要' in material
    assert originals[1] in material
    assert originals[0] not in material and originals[2] not in material
    calls = len(requests)
    assert (await client.post(url + '/compact')).json()['data'] is False
    assert len(requests) == calls


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_legacy_history_clear_retires_model_context_and_keeps_the_selected_model(lab, monkeypatch):
    requests = []
    real_send = httpx.AsyncClient.send

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await real_send(client, request, **kwargs)
        body = json.loads(request.content)
        requests.append(body)
        content = '旧摘要必须清除' if is_compaction(body) else f"答复 {body['messages'][-1]['content']}"
        return reply(request, body, content)

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    client, url = lab
    for index in range(4):
        await send(lab, index, f'旧对话 {index}')
    assert (await client.post(url + '/compact')).json()['data'] is True
    before = (await client.get(url + '/snapshot')).json()['data']
    clear = await client.delete(f"/api/v1/studio/experiment-sessions/{before['session_id']}/messages")
    assert clear.is_success and clear.json()['data'] is None
    after = (await client.get(url + '/snapshot')).json()['data']
    assert after['history']['messages'] == []
    generation = after['conversation_generation']
    accepted = await client.post(url + '/turns', headers={'X-Conversation-Generation': str(generation)},
                                 json={'request_id': 'after-clear', 'text': '清空后的第一条'})
    assert accepted.status_code == 202, accepted.text
    terminal = await wait_for_chat_event(client, url, 'after-clear', 'turn.completed', 'turn.failed')
    assert terminal['type'] == 'turn.completed'
    assert requests[-1]['model'] == 'selected-lab-text'
    assert [item['content'] for item in requests[-1]['messages'] if item['role'] != 'system'] == ['清空后的第一条']
    assert generation == before['conversation_generation'] + 1
    assert after['cursor'] > before['cursor']
    reset = (await read_chat_events(client, url, after=before['cursor']))[0]
    assert reset['type'] == 'conversation.reset' and reset['cursor'] == after['cursor']
    stale = await client.post(url + '/turns', json={'request_id': 'turn-0', 'text': '旧对话 0'})
    assert stale.status_code == 409


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize(('failure', 'status', 'code'), [
    ('provider', 502, 'CHAT_COMPACTION_FAILED'),
    ('timeout', 504, 'CHAT_COMPACTION_TIMEOUT'),
    ('new_turn', 409, 'CHAT_COMPACTION_CHANGED'),
])
async def test_failed_compaction_keeps_the_existing_summary(lab, monkeypatch, failure, status, code):
    first = True
    summary_started, release_summary = asyncio.Event(), asyncio.Event()
    requests = []
    real_send = httpx.AsyncClient.send

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await real_send(client, request, **kwargs)
        body = json.loads(request.content)
        requests.append(body)
        if not is_compaction(body):
            return reply(request, body, f"答复 {body['messages'][-1]['content']}")
        if first:
            return reply(request, body, '已保存摘要')
        if failure == 'provider':
            return httpx.Response(400, request=request, json={'error': {'message': 'provider unavailable'}})
        if failure == 'timeout':
            raise httpx.ReadTimeout('provider timeout', request=request)
        summary_started.set()
        await release_summary.wait()
        return reply(request, body, '不应应用的摘要')

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    client, url = lab
    for index in range(4):
        await send(lab, index, f'讨论第{index}次')
    assert (await client.post(url + '/compact')).json()['data'] is True
    await send(lab, 4, '已有四轮可读取原文')
    first = False
    attempt = asyncio.create_task(client.post(url + '/compact'))
    try:
        if failure == 'new_turn':
            await asyncio.wait_for(summary_started.wait(), timeout=5)
            await send(lab, 5, '另一个窗口发送了新轮次')
    finally:
        release_summary.set()
        result = await asyncio.wait_for(attempt, timeout=8)
    assert result.status_code == status, result.text
    assert result.json()['message'] == code
    await send(lab, 6, '仍可用原上下文继续')
    model_input = json.dumps(requests[-1]['messages'], ensure_ascii=False)
    assert '已保存摘要' in model_input and '讨论第1次' in model_input
    assert '讨论第0次' not in model_input and '不应应用的摘要' not in model_input


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_background_output_can_be_archived_during_compaction_and_read_again(lab, monkeypatch):
    client, url = lab
    async with client.canvas_sessions.begin() as db:
        model = await db.get(Model, 'lab-text')
        model.capability_profile = {**model.capability_profile, 'tool_calling': {'declaration': 'supported'}}
    prompt = '原始生成提示词，精确约束' * 80
    summary_started, release_summary = asyncio.Event(), asyncio.Event()
    requests = []
    real_send = httpx.AsyncClient.send

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test' or 'chat/completions' not in request.url.path:
            return await real_send(client, request, **kwargs)
        body = json.loads(request.content)
        requests.append(body)
        last = body['messages'][-1]
        if is_compaction(body):
            material = json.loads(last['content'])
            tool, = material['turns'][0]['tool_results']
            assert tool['tool_call_id'] == 'archive-call' and tool['status'] == 'queued'
            assert prompt not in last['content']
            summary_started.set()
            await release_summary.wait()
            return reply(request, body, '最初轮次提交了图片，可查 archive-call')
        if last['role'] == 'tool':
            receipt = json.loads(last['content'])
            if receipt.get('status') == 'available':
                return reply(request, body, '答复 查阅旧回执')
            if last['tool_call_id'] == 'revise-call':
                return reply(request, body, '答复 修订旧产物')
            return reply(request, body, '答复 生成早期资料')
        if last['content'] == '生成早期资料':
            return reply(request, body, call=('archive-call', 'generate_image', {'prompt': prompt, 'submit_only': True}))
        if last['content'] == '查阅旧回执':
            model_input = json.dumps(body['messages'], ensure_ascii=False)
            assert 'archive-call' in model_input and artifact_id in model_input
            assert prompt not in model_input
            return reply(request, body, call=('read-receipt', 'read_tool_result',
                                           {'turn_id': 'turn-0', 'tool_call_id': 'archive-call', 'view': 'original'}))
        if last['content'] == '修订旧产物':
            return reply(request, body, call=('revise-call', 'revise_artifact',
                {'modality': 'image', 'source_file_id': artifact_id, 'changes': {}, 'submit_only': True}))
        return reply(request, body, f"答复 {last['content']}")

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    await send(lab, 0, '生成早期资料')
    for index in range(1, 4):
        await send(lab, index, f'继续讨论{index}')
    before = (await client.get(url + '/snapshot')).json()['data']
    task, = [m for m in before['history']['messages'] if m['role'] == 'task']
    assert task['media_receipt']['status'] == 'queued'
    attempt = asyncio.create_task(client.post(url + '/compact'))
    try:
        await asyncio.wait_for(summary_started.wait(), timeout=5)

        async def head(**_):
            raise ClientError({'Error': {'Code': 'NoSuchKey'}}, 'HeadObject')

        def generate(request):
            assert json.loads(request.content)['prompt'] == prompt
            return httpx.Response(200, json={'data': [{'b64_json': 'YQ=='}]})

        monkeypatch.setattr('app.core.storage.get_file_info', head)
        async with httpx.AsyncClient(transport=httpx.MockTransport(generate)) as http:
            worker = TaskWorker(client.canvas_sessions, client=http)
            try:
                await worker.tick()
                await asyncio.gather(*list(worker.jobs.values()))
            finally:
                worker.text_pool.shutdown(wait=True)
        during = (await client.get(url + '/snapshot')).json()['data']
        assert during['cursor'] > before['cursor']
        archived, = [m['media_receipt'] for m in during['history']['messages'] if m['role'] == 'task']
        assert archived['status'] == 'succeeded', archived
        artifact_id = archived['artifacts'][0]['file_id']
    finally:
        release_summary.set()
        result = await asyncio.wait_for(attempt, timeout=8)
    assert result.is_success and result.json()['data'] is True, result.text

    await send(lab, 4, '查阅旧回执')
    fragment = json.loads(requests[-1]['messages'][-1]['content'])
    receipt = json.loads(fragment['content'])
    assert receipt['task_id'] == archived['task_id'] and receipt['status'] == 'queued'
    await send(lab, 5, '修订旧产物')
    history = (await client.get(url + '/snapshot')).json()['data']['history']['messages']
    original, revision = [m for m in history if m['role'] == 'task']
    assert original['media_receipt']['artifacts'][0]['file_id'] == artifact_id
    assert revision['media_receipt']['status'] == 'queued' and revision['payload']['source_file_id'] == artifact_id
