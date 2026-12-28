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
@pytest.mark.parametrize('change', [
    'revoked', 'subject', 'tenant', 'skill', 'same_skill', 'model', 'unchanged',
    'rotation', 'disabled', 'service', 'capability', 'default',
])
async def test_worker_rechecks_expired_turn(lab, local_agent, monkeypatch, change, tmp_path):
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
            # 受理前也要核实成员。仅在持久化轮次可见后模拟执行中断。
            from app.models.experiment_sessions import ExperimentSession
            async with client.canvas_sessions() as db:
                active = (await db.get(ExperimentSession, url.rsplit('/', 1)[1])).active_turn
            if active == 'interrupted':
                entered.set()
                await release.wait()
        return await resolve(**binding)

    monkeypatch.setattr(identity, 'resolve', delayed)
    shortcut = change in ('skill', 'same_skill')
    if shortcut:
        from pathlib import Path
        from app.services.chat import lab_access

        # 在独立目录装配实际产品方法，避免修改共享安装。
        package = Path(lab_access.__file__).resolve().parents[2]
        relative = Path('assistant_skills/image-generation/SKILL.md')
        skill = tmp_path / relative
        skill.parent.mkdir(parents=True)
        original = (package / relative).read_text(encoding='utf-8')
        skill.write_text(original, encoding='utf-8')
        monkeypatch.setattr(lab_access, '__file__', str(tmp_path / 'services/chat/lab_access.py'))
        models = url.replace('/sessions/chat/', '/sessions/lab/') + '/models'
        assert (await client.patch(models, json={'image': 'canvas-image'})).is_success
    cases.append(('接续结果', 'stop'))
    body = {'request_id': 'interrupted', 'text': '/imagegen 雨夜' if shortcut else '等待检查'}
    result = await client.post(url + '/turns', json=body)
    assert result.status_code == 202, result.text
    worker = TaskWorker(client.canvas_sessions, identity_provider=identity)
    try:
        await asyncio.wait_for(entered.wait(), 4)
        identity.valid = change != 'revoked'
        if change == 'skill':
            skill.write_text(original.replace('version: ', 'version: next-', 1), encoding='utf-8')
        if change in ('subject', 'tenant'):
            principal = await identity.current()

            async def changed(**binding):
                if change == 'subject':
                    return principal.model_copy(update={'user': principal.user.model_copy(update={'user_id': 'peer'})})
                membership = principal.membership.model_copy(update={'tenant_id': 'other'})
                return principal.model_copy(update={'membership': membership})

            identity.resolve = changed
        from app.models.llm import Model, ModelSettings
        async with client.canvas_sessions.begin() as db:
            provider = await db.get(Provider, 'canvas-provider')
            model = await db.get(Model, 'lab-text')
            if change == 'model':
                model.name = 'different-model'
            elif change == 'rotation':
                provider.api_key = 'rotated-local-only'
            elif change == 'disabled':
                provider.status = 'disabled'
            elif change == 'service':
                provider.base_url = endpoint + '/other'
            elif change == 'capability':
                model.capability_profile = {'tool_calling': {'declaration': 'unsupported'}}
            elif change == 'default':
                (await db.get(ModelSettings, 1)).default_text_model_id = 'lab-text'
        clock = turn_recovery.now
        monkeypatch.setattr(turn_recovery, 'now', lambda: clock() + timedelta(minutes=2))
        await worker.tick()
        await asyncio.gather(*list(worker.chat_jobs.values()))
        allowed = change in ('unchanged', 'rotation', 'default', 'same_skill')
        assert len(receipts) == int(allowed)
        if allowed:
            assert receipts[0]['request']['model'] == 'selected-lab-text'
            if shortcut:
                assert any(original.split('---', 2)[2].strip() in message['content']
                           for message in receipts[0]['request']['messages'])
        identity.valid = True
        identity.resolve = resolve
        if change == 'skill':
            skill.write_text(original, encoding='utf-8')
        event = await wait_for_chat_event(client, url, 'interrupted', 'turn.failed', 'turn.completed')
        assert event['type'] == ('turn.completed' if allowed else 'turn.failed')
        if not allowed:
            assert (await client.post(url + '/turns', json=body)).is_success
            await worker.tick()
            await asyncio.gather(*list(worker.chat_jobs.values()))
            assert not receipts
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
    assert (await client.get(url + '/snapshot')).is_success
    answer = await client.post(url + '/turns/turn-1/answer', json={'question_id': 'choice', 'file_id': 'original'})
    assert answer.status_code == 403, answer.text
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


@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('status', [403, 503])
async def test_membership_rechecked_before_lab_actions(lab, local_agent, status):
    """入口已识别用户，但按原绑定复核时可能暂不可用或已失权。"""
    from app.core.identity import IdentityUnavailable, InvalidMembership

    client, url = lab
    identity, receipts, _, _ = local_agent
    original = identity.resolve
    before = (await client.get(url + '/snapshot')).json()['data']

    async def unavailable(**binding):
        raise IdentityUnavailable if status == 503 else InvalidMembership

    identity.resolve = unavailable
    special = url.replace('/sessions/chat/', '/sessions/lab/')
    for method, route, body in (
        ('GET', url + '/snapshot', None),
        ('GET', url + '/events?follow=false', None),
        ('POST', url + '/turns', {'request_id': 'denied', 'text': '不应受理'}),
        ('PATCH', special + '/models', {'text': 'canvas-text'}),
        ('POST', special + '/turns/unknown/stop', None),
        ('POST', url + '/compact', None),
        ('POST', url + '/reset', None),
    ):
        response = await client.request(method, route, json=body)
        assert response.status_code == status, (route, response.text)
    identity.resolve = original
    assert (await client.get(url + '/snapshot')).json()['data'] == before
    assert not receipts


@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_reply_waits_for_identity_without_resending(lab, local_agent):
    import asyncio
    from app.core.identity import IdentityUnavailable
    from tests.chat_events import wait_for_chat_event

    client, url = lab
    identity, receipts, cases, endpoint = local_agent
    async with client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).base_url = endpoint

    resolve = identity.resolve

    checked = asyncio.Event()

    async def unavailable_once(**binding):
        identity.resolve = resolve
        checked.set()
        raise IdentityUnavailable

    def temporarily_unavailable(_request):
        identity.resolve = unavailable_once
        return '保留这次答复'

    cases.append((temporarily_unavailable, 'stop'))
    result = await client.post(url + '/turns', json={'request_id': 'once', 'text': '仅执行一次'})
    assert result.status_code == 202
    await asyncio.wait_for(checked.wait(), 5)
    event = await wait_for_chat_event(client, url, 'once', 'turn.failed', 'turn.completed')
    assert event['type'] == 'turn.completed', event
    history = (await client.get(url + '/snapshot')).json()['data']['history']['messages']
    assert history[-1]['content'] == '保留这次答复'
    assert len(receipts) == 1


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_cleared_media_submission_cannot_recreate_a_cancelled_task(canvas_client, local_agent):
    _, receipts, _, endpoint = local_agent
    async with canvas_client.canvas_sessions.begin() as db:
        source = await db.get(Provider, 'canvas-provider')
        source.api_key, source.base_url = 'local-only', endpoint
    sessions = '/api/v1/studio/experiment-sessions'
    session = (await canvas_client.post(sessions, json={'lab_type': 'image'})).json()['data']['id']
    url = '/api/v1/studio/chat/sessions/image/' + session
    body = {'model_id': 'canvas-image', 'execution_prompt': '生成图片',
            'operation_input': {'kind': 'image_generation', 'target_ratio': '1:1', 'count': 1}}
    headers = {'Idempotency-Key': 'original'}
    assert (await canvas_client.post(url + '/turns', json=body, headers=headers)).status_code == 202
    history = (await canvas_client.get(url + '/snapshot')).json()['data']['history']
    task = '/api/v1/film/tasks/' + history['messages'][-1]['task_id']
    assert (await canvas_client.post(task + '/cancel', json={})).is_success
    assert (await canvas_client.delete(f'{sessions}/{session}/messages')).is_success
    assert (await canvas_client.post(url + '/turns', json=body, headers=headers)).status_code == 409
    assert (await canvas_client.get(task + '/result')).json()['data']['status'] == 'cancelled'
    assert not (await canvas_client.get(url + '/snapshot')).json()['data']['history']['messages']
    assert not receipts
