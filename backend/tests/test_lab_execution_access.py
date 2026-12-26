"""实验室取材后再次核实原成员，按回环提供方实收和公开回读判定。"""
import pytest

from app.models.llm import Provider
from tests.test_agent_tool_access import local_agent
from tests.test_lab_chat_compaction_api import canvas_client, canvas_file_store, lab, send


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_compaction_verifies_member_before_sending_history(lab, local_agent):
    client, url = lab
    identity, receipts, cases, endpoint = local_agent
    async with client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).base_url = endpoint
    cases.extend([(f'答复 场景{i}', 'stop') for i in range(4)] + [('场景摘要', 'stop')])
    for i in range(4):
        await send(lab, i, f'场景{i}')
    identity.valid = False
    response = await client.post(url + '/compact')
    assert len(receipts) == 4
    assert response.status_code == 403
    identity.valid = True
    assert (await client.post(url + '/compact')).json()['data'] is True
    assert len(receipts) == 5
    assert '场景0' in str(receipts[-1]['request'])


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_tool_response_requires_original_member(lab, local_agent):
    from tests.chat_events import wait_for_chat_event

    client, url = lab
    identity, receipts, cases, endpoint = local_agent
    async with client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).base_url = endpoint

    def revoke(_request):
        identity.valid = False
        return [{'id': 'previous', 'type': 'function', 'function': {
            'name': 'simplify_script', 'arguments': '{"script_text":"不得再次发送"}',
        }}]

    cases.extend([(revoke, 'tool_calls'), ('不得发布', 'stop'), ('不得继续', 'stop')])
    result = await client.post(url + '/turns', json={'request_id': 'lost', 'text': '精简脚本'})
    assert result.status_code == 202
    await identity.restore_for_replay()
    event = await wait_for_chat_event(client, url, 'lost', 'turn.failed', 'turn.completed')
    assert len(receipts) == 1
    assert event['type'] == 'turn.failed'
    history = (await client.get(url + '/snapshot')).json()['data']['history']['messages']
    assert not any('不得' in msg['content'] for msg in history)


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('change', ['revoked', 'model', 'unchanged'])
async def test_worker_rechecks_expired_turn(lab, local_agent, monkeypatch, change):
    import asyncio
    from datetime import timedelta

    from app.services.chat import turn_recovery
    from app.task_worker import TaskWorker
    from tests.chat_events import wait_for_chat_event

    client, url = lab
    identity, receipts, cases, endpoint = local_agent
    async with client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).base_url = endpoint
    entered, release = asyncio.Event(), asyncio.Event()
    resolve = identity.resolve

    async def delayed(**binding):
        if not entered.is_set():
            entered.set()
            await release.wait()
        return await resolve(**binding)

    monkeypatch.setattr(identity, 'resolve', delayed)
    cases.append(('接续结果', 'stop'))
    result = await client.post(url + '/turns', json={'request_id': 'interrupted', 'text': '等待检查'})
    assert result.status_code == 202
    worker = TaskWorker(client.canvas_sessions, identity_provider=identity)
    try:
        await asyncio.wait_for(entered.wait(), 4)
        identity.valid = change != 'revoked'
        if change == 'model':
            from app.models.llm import Model
            async with client.canvas_sessions.begin() as db:
                (await db.get(Model, 'lab-text')).name = 'different-model'
        clock = turn_recovery.now
        monkeypatch.setattr(turn_recovery, 'now', lambda: clock() + timedelta(minutes=2))
        await worker.tick()
        await asyncio.gather(*list(worker.chat_jobs.values()))
        assert len(receipts) == (1 if change == 'unchanged' else 0)
        identity.valid = True
        event = await wait_for_chat_event(client, url, 'interrupted', 'turn.failed', 'turn.completed')
        assert event['type'] == ('turn.completed' if change == 'unchanged' else 'turn.failed')
    finally:
        release.set()
        await asyncio.sleep(.1)
        worker.text_pool.shutdown(wait=True)


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_trial_requires_visible_reference_even_in_owned_session(canvas_client, monkeypatch):
    from app.api.identity import get_identity_provider
    from app.main import app
    from app.models.studio import FileItem
    from tests.test_experiment_access import Members

    members = Members()
    members.tenant = 'default'
    monkeypatch.setitem(app.dependency_overrides, get_identity_provider, lambda: members)
    async with canvas_client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).api_key = 'local-only'
        db.add(FileItem(id='hidden', owner_user_id='peer', type='image', name='其他人', storage_key='other.png'))
    created = await canvas_client.post('/api/v1/studio/experiment-sessions', json={'lab_type': 'image'})
    url = '/api/v1/studio/chat/sessions/image/' + created.json()['data']['id']
    response = await canvas_client.post(url + '/turns', headers={'Idempotency-Key': 'trial'}, json={
        'model_id': 'canvas-image', 'execution_prompt': '修改图片',
        'media': {'references': [{'file_id': 'hidden', 'media_kind': 'image', 'ordinal': 0}]},
        'operation_input': {'kind': 'image_generation', 'target_ratio': '1:1', 'count': 1},
    })
    assert response.status_code == 404, response.text
    assert not (await canvas_client.get(url + '/snapshot')).json()['data']['history']['messages']


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_media_worker_rechecks_admin_access_to_someone_elses_session(canvas_client, local_agent):
    import asyncio
    from app.core.identity import Principal, TenantMembership, UserIdentity
    from app.task_worker import TaskWorker

    identity, receipts, cases, endpoint = local_agent
    async with canvas_client.canvas_sessions.begin() as db:
        source = await db.get(Provider, 'canvas-provider')
        source.api_key, source.base_url = 'local-only', endpoint
    created = await canvas_client.post('/api/v1/studio/experiment-sessions', json={'lab_type': 'image'})
    url = '/api/v1/studio/chat/sessions/image/' + created.json()['data']['id']
    admin = True

    async def current():
        return Principal(user=UserIdentity(user_id='second', display_name='成员'),
                         membership=TenantMembership(tenant_id='default', is_tenant_admin=admin))

    identity.current = current
    response = await canvas_client.post(url + '/turns', headers={'Idempotency-Key': 'owned'}, json={
        'model_id': 'canvas-image', 'execution_prompt': '生成图片',
        'operation_input': {'kind': 'image_generation', 'target_ratio': '1:1', 'count': 1},
    })
    assert response.status_code == 202, response.text
    cases.append(('拒绝', 400))
    admin = False
    import httpx
    async with httpx.AsyncClient() as http:
        worker = TaskWorker(canvas_client.canvas_sessions, client=http, identity_provider=identity)
        try:
            await worker.tick()
            await asyncio.gather(*list(worker.jobs.values()))
        finally:
            worker.text_pool.shutdown(wait=True)
    assert receipts == []
    assert (await canvas_client.get(url + '/snapshot')).status_code == 404


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_replay_receipt_belongs_to_the_admitting_member(lab, local_agent):
    from app.core.identity import Principal, TenantMembership, UserIdentity
    from tests.chat_events import read_chat_events

    client, url = lab
    identity, receipts, cases, endpoint = local_agent
    async with client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).base_url = endpoint
    cases.append(('答复 天气', 'stop'))
    await send(lab, 1, '天气')
    body = {'request_id': 'turn-1', 'text': '天气'}
    replay = await client.post(url + '/turns', json=body)
    assert replay.status_code == 202
    for change in ({'text': '改文'}, {'file_ids': ['other']}):
        assert (await client.post(url + '/turns', json=body | change)).status_code == 409
    events = await read_chat_events(client, url)
    assert [event['type'] for event in events].count('turn.accepted') == 1
    snapshot = (await client.get(url + '/snapshot')).json()['data']
    assert [msg['role'] for msg in snapshot['history']['messages']] == ['user', 'assistant']
    for field in ('_execution_progress', 'operation_id', 'authorized_scope', 'initiator'):
        assert field not in str((events, snapshot, receipts))

    async def other_admin():
        return Principal(user=UserIdentity(user_id='another', display_name='另一管理员'),
                         membership=TenantMembership(tenant_id='default', is_tenant_admin=True))

    identity.current = other_admin
    for text in ('天气', '改文'):
        assert (await client.post(url + '/turns', json=body | {'text': text})).status_code == 403
    assert len(receipts) == 1


@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('segments', [1, 3])
async def test_compact_then_ask_with_pending_choice(lab, local_agent, segments):
    from app.models.llm import Model

    client, url = lab
    _, receipts, cases, endpoint = local_agent
    async with client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).base_url = endpoint
    questions = ['旧稿已失效，待定蓝色' + str(i) + '云' * 320 for i in range(segments)]
    questions += ['保留山景', '最近两人', '傍晚']
    for i, question in enumerate(questions):
        cases.append(('答复 ' + question, 'stop'))
        await send(lab, i, question)
    async with client.canvas_sessions.begin() as db:
        if segments > 1:
            (await db.get(Model, 'lab-text')).capability_profile = {
                'max_input_tokens': 560, 'native_streaming': {'declaration': 'unsupported'}}
    cases.extend([(f'待定蓝色第{i}段', 'stop') for i in range(segments)])
    result = await client.post(url + '/compact')
    assert result.json()['data'] is True, result.text
    assert (await client.post(url + '/compact')).json()['data'] is False
    snapshot = (await client.get(url + '/snapshot')).json()['data']
    assert '_compaction_progress' not in str(snapshot)
    compressed = receipts[len(questions):]
    assert len(compressed) == segments
    for i, receipt in enumerate(compressed):
        request = receipt['request']
        assert request['max_tokens'] > 0
        assert questions[i] in str(request['messages'])
        if i:
            assert f'待定蓝色第{i-1}段' in str(request['messages'])
    async with client.canvas_sessions.begin() as db:
        (await db.get(Model, 'lab-text')).capability_profile = {'native_streaming': {'declaration': 'unsupported'}}
    cases.append(('答复 接着做什么', 'stop'))
    await send(lab, len(questions), '接着做什么')
    following = receipts[-1]['request']
    assert following['tools']
    history = str(following['messages'])
    assert f'待定蓝色第{segments-1}段' in history and '旧稿已失效' not in history
    assert all(q in history for q in ['保留山景', '最近两人', '傍晚', '接着做什么'])


@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_changed_compaction_model_cannot_publish_stale_summary(lab, local_agent):
    import asyncio
    from threading import Event

    client, url = lab
    _, receipts, cases, endpoint = local_agent
    async with client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).base_url = endpoint
    for i in range(4):
        cases.append((f'答复 镜头{i}', 'stop'))
        await send(lab, i, f'镜头{i}')
    entered, release = Event(), Event()

    def hold(_request):
        entered.set()
        assert release.wait(10)
        return '旧模型摘要'

    cases.append((hold, 'stop'))
    attempt = asyncio.create_task(client.post(url + '/compact'))
    try:
        assert await asyncio.to_thread(entered.wait, 5)
        assert (await client.post(url + '/compact')).status_code == 409
        models = url.replace('/sessions/chat/', '/sessions/lab/') + '/models'
        assert (await client.patch(models, json={'text': 'canvas-text'})).is_success
    finally:
        release.set()
        result = await attempt
    assert len(receipts) == 5
    assert result.status_code == 409, result.text
