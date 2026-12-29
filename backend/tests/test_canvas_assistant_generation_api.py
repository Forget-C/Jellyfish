"""Generation authorization at the canvas HTTP and Worker boundaries."""

import asyncio
from hashlib import sha256
import json

import httpx
import pytest

from app.models.llm import Model, ModelSettings, Provider
from app.models.task import Task
from app.services.approval import ApprovalAccess, ApprovalScope, ApprovalService
from app.services.generation_canvas.approved_generation import CanvasGenerationApprovals
from app.task_worker import TaskWorker, WorkerLimits
from tests.test_generation_canvas_images import image_storage  # noqa: F401
from tests.test_generation_canvas_runs import runtime  # pylint: disable=unused-import
from tests.canvas_urls import canvas_params
from tests.chat_events import (canvas_chat_action_url, canvas_chat_url, observe_canvas_turn,
                              read_canvas_chat_snapshot, read_canvas_events)


async def _controlled_text_generation(runtime, monkeypatch, second_started=None, release=None):
    async with runtime.sessions.begin() as db:
        model = await db.get(Model, runtime.model_id)
        model.capability_profile = {'tool_calling': {'declaration': 'supported'}}
        settings = await db.get(ModelSettings, 1)
        if settings is None:
            settings = ModelSettings(id=1, tenant_id='default')
            db.add(settings)
        settings.default_text_model_id = model.id

    original_send = httpx.AsyncClient.send
    execution_inputs = []

    async def respond(client, request, **kwargs):
        if request.url.host != 'frozen.test':
            return await original_send(client, request, **kwargs)
        body = json.loads(request.content)
        if body.get('stream'):
            execution_inputs.append(body['messages'][-1]['content'])
            if len(execution_inputs) == 2 and second_started is not None:
                second_started.set()
                await release.wait()
            chunk = {'choices': [{'index': 0, 'delta': {'role': 'assistant', 'content': 'Result'},
                                  'finish_reason': 'stop'}]}
            return httpx.Response(200, request=request, text=f'data: {json.dumps(chunk)}\n\ndata: [DONE]\n\n',
                                  headers={'Content-Type': 'text/event-stream'})
        if any(item['role'] == 'tool' for item in body['messages']):
            message = {'role': 'assistant', 'content': '已收到指令'}
            reason = 'stop'
        else:
            message = {'role': 'assistant', 'tool_calls': [{'id': 'read-context', 'type': 'function',
                'function': {'name': 'read_canvas', 'arguments': '{}'}}]}
            reason = 'tool_calls'
        return httpx.Response(200, request=request, json={
            'id': 'answer', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
            'choices': [{'index': 0, 'finish_reason': reason, 'message': message}],
        })

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    return execution_inputs


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['independent'], indirect=True)
@pytest.mark.parametrize(('action', 'expected'), [
    ('stop', ['succeeded', 'succeeded']),
    ('withdraw_other', ['succeeded'] * 3),
    ('stop_reply', ['succeeded'] * 3),
    ('cancel', ['succeeded', 'cancelled', 'succeeded']),
])
async def test_three_versions_keep_independent_deliveries(runtime, monkeypatch, action, expected):
    second_started, release = asyncio.Event(), asyncio.Event()
    inputs = await _controlled_text_generation(runtime, monkeypatch, second_started, release)
    current = (await runtime.client.get(runtime.url)).json()['data']
    endpoint, _, query = runtime.url.partition('?')
    suffix = '?' + query if query else ''
    assistant = endpoint + '/assistant' + suffix
    runs = endpoint + '/runtime' + suffix
    command = {'request_id': 'variants', 'text': '请按当前配置生成三版', 'context': {
        'draft': current['document'], 'revision': current['revision'], 'scope': 'selection', 'card_ids': ['m'],
    }}
    sent = await observe_canvas_turn(runtime.client, assistant, json=command)
    assert sent.receipt.status_code == 202, sent.receipt.text
    async with httpx.AsyncClient() as transport:
        worker = TaskWorker(runtime.sessions, client=transport)
        try:
            async with asyncio.timeout(12):
                while not second_started.is_set():
                    await worker.tick()
                    await asyncio.sleep(0.1)
            first, second = (await runtime.client.get(runs)).json()['data']['runs']
            assert first['nodes'][0]['status'] == 'succeeded'
            assert second['nodes'][0]['status'] == 'running'
            if action == 'cancel':
                cancelled = await runtime.client.post(endpoint + f"/runs/{second['id']}/cancel" + suffix)
                assert cancelled.status_code == 200, cancelled.text
                assert cancelled.json()['data']['nodes'][0]['task_id'] == second['nodes'][0]['task_id']
            elif action == 'stop_reply':
                replying, proceed = asyncio.Event(), asyncio.Event()
                original_send = httpx.AsyncClient.send

                async def hold_reply(client, request, **kwargs):
                    if request.url.host == 'frozen.test':
                        replying.set()
                        await proceed.wait()
                    return await original_send(client, request, **kwargs)

                monkeypatch.setattr(httpx.AsyncClient, 'send', hold_reply)
                reply = asyncio.create_task(observe_canvas_turn(runtime.client, assistant, json={
                    **command, 'request_id': 'question', 'text': '只给我一句提示词建议',
                }))
                try:
                    await asyncio.wait_for(replying.wait(), 5)
                    stop = canvas_chat_action_url(assistant, '/turns/question/stop/snapshot')
                    stopped = await runtime.client.post(stop)
                    assert stopped.status_code == 200, stopped.text
                finally:
                    proceed.set()
                    await reply
            else:
                target = 'variants'
                if action == 'withdraw_other':
                    target = 'additional'
                    extra = await observe_canvas_turn(runtime.client, assistant, json={
                        **command, 'request_id': target, 'text': '请按当前配置生成一版',
                    })
                    assert extra.detail['generation']['state'] == 'queued'
                stop = canvas_chat_action_url(assistant, f'/turns/{target}/stop/snapshot')
                stopped = await runtime.client.post(stop)
                assert stopped.status_code == 200, stopped.text
                assert stopped.json()['data']['turns'][-1]['generation']['state'] == 'stopped'
        finally:
            release.set()
            await asyncio.gather(*worker.jobs.values())
            worker.text_pool.shutdown(wait=False)

        resumed = TaskWorker(runtime.sessions, client=transport)
        try:
            for _ in range(4):
                await resumed.tick()
                await asyncio.gather(*resumed.jobs.values())
        finally:
            resumed.text_pool.shutdown(wait=False)
    history = (await read_canvas_chat_snapshot(runtime.client, assistant)).json()['data']['history']
    if action == 'stop_reply':
        question = history['turns'][1]
        assert question['stopped'] and not question['reply'] and not question['generation']
    if action == 'withdraw_other':
        withdrawn = history['turns'][1]['generation']
        assert withdrawn['state'] == 'stopped' and withdrawn['versions'] == []
    generation = history['turns'][0]['generation']
    published = (await runtime.client.get(runs)).json()['data']['runs']
    assert published[0] == first
    assert published[1]['id'] == second['id']
    assert [item['run_id'] for item in generation['versions']] == [run['id'] for run in published]
    assert [item['state'] for item in generation['versions']] == expected
    assert [run['nodes'][0]['status'] for run in published] == expected
    assert inputs == ['Frozen prompt'] * len(expected)


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['independent', pytest.param('mysql', marks=pytest.mark.integration)], indirect=True)
async def test_worker_resumes_exact_authorized_versions(runtime, monkeypatch):
    execution_inputs = await _controlled_text_generation(runtime, monkeypatch)
    from app.core.identity import SingleUserIdentityProvider
    from app.core.tenant_access import TenantAccess
    scoped = TenantAccess(await SingleUserIdentityProvider().current(), runtime.sessions.kw['bind'])
    current = (await runtime.client.get(runtime.url)).json()['data']
    endpoint, _, query = runtime.url.partition('?')
    assistant = endpoint + '/assistant' + ('?' + query if query else '')
    runs = endpoint + '/runtime' + ('?' + query if query else '')
    command = {'request_id': 'explicit-three', 'text': '请按当前配置生成三版', 'context': {
        'draft': current['document'], 'revision': current['revision'], 'scope': 'selection', 'card_ids': ['m'],
    }}
    discussion = await observe_canvas_turn(runtime.client, assistant, json={
        **command, 'request_id': 'discussion', 'text': '提示词里写「生成三版」，这句是否清楚？',
    })
    assert discussion.receipt.status_code == 202, discussion.receipt.text
    assert discussion.detail['generation'] is None
    for request_id, text, prompt in (
        ('unclear-count', '请生成几版', '请明确生成数量'),
        ('changed-count', '生成一版，改成三版', '请明确生成数量'),
        ('model-choice', '帮我选个模型生成一版', '请先确认生成模型'),
    ):
        clarification = await observe_canvas_turn(runtime.client, assistant, json={
            **command, 'request_id': request_id, 'text': text,
        })
        assert clarification.detail['generation'] is None
        assert prompt in clarification.detail['reply']
    stopped_command = {**command, 'request_id': 'stopped-before-admission', 'text': '生成一版'}
    requested = await observe_canvas_turn(runtime.client, assistant, json=stopped_command)
    assert requested.receipt.status_code == 202, requested.receipt.text
    stop_url = canvas_chat_url(assistant) + '/turns/stopped-before-admission/stop/snapshot' + ('?' + query if query else '')
    stopped = await runtime.client.post(stop_url)
    assert stopped.status_code == 200, stopped.text
    assert stopped.json()['data']['turns'][-1]['generation']['state'] == 'stopped'
    async with httpx.AsyncClient() as transport:
        worker = TaskWorker(runtime.sessions, client=transport)
        try:
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
        finally:
            worker.text_pool.shutdown(wait=False)
    assert (await runtime.client.get(runs)).json()['data']['runs'] == []
    response = await observe_canvas_turn(runtime.client, assistant, json=command)
    assert response.receipt.status_code == 202, response.receipt.text
    assert response.detail['generation']['requested_count'] == 3
    assert (await runtime.client.get(runs)).json()['data']['runs'] == []
    delete_params = {**canvas_params(runtime.url), 'expected_revision': current['revision']}
    refused = await runtime.client.delete(runtime.url, params=delete_params)
    assert refused.status_code == 409, refused.text
    assert refused.json()['detail']['code'] == 'CANVAS_APPROVED_GENERATION_PENDING'
    reset_url = canvas_chat_url(assistant) + '/reset'
    refused_reset = await runtime.client.post(reset_url)
    assert refused_reset.status_code == 409, refused_reset.text
    assert refused_reset.json()['detail']['code'] == 'CANVAS_APPROVED_GENERATION_PENDING'
    async with scoped.session() as db:
        access = ApprovalAccess(scope=ApprovalScope(kind='canvas', id=current['document']['id']),
                                actor_id='canvas-assistant', permissions={'read', 'submit'})
        approvals = ApprovalService(db)
        stopped_request = await approvals.read_submitted(
            access, object_type='canvas-generation', object_id='stopped-before-admission:1',
            idempotency_key='preview:original',
        )
        assert stopped_request is not None
        stopped_decision, = await approvals.list_decisions(access, stopped_request.id)
        assert stopped_decision.action == 'approve'
        withdrawn = await CanvasGenerationApprovals(db).read_receipt(access, stopped_decision.id)
        assert withdrawn.state == 'cancelled'
        assert withdrawn.admission is None
        request = await approvals.read_submitted(
            access, object_type='canvas-generation', object_id='explicit-three:1', idempotency_key='preview:original',
        )
        assert request is not None
        assert [item.action for item in await approvals.list_decisions(access, request.id)] == ['approve']

    async with httpx.AsyncClient() as transport:
        first = TaskWorker(runtime.sessions, client=transport)
        try:
            await first.tick()
            await asyncio.gather(*first.jobs.values())
        finally:
            first.text_pool.shutdown(wait=False)
        initial = (await runtime.client.get(runs)).json()['data']['runs']
        assert len(initial) == 1
        assert initial[0]['nodes'][0]['status'] == 'succeeded'
        task_id = initial[0]['nodes'][0]['task_id']
        result = (await runtime.client.get(f'/api/v1/film/tasks/{task_id}/result')).json()['data']
        assert result['decision_user_id'] == result['initiator_user_id'] == 'admin'
        assert result['operation_source'] == 'assistant'
        receipt_events = await read_canvas_events(runtime.client, assistant)
        first_version = next(event for event in receipt_events if event['subject'] == 'generation'
                             and event['turn_id'] == 'explicit-three')
        assert first_version['occurred_at']
        assert [version['version'] for version in first_version['detail']['generation']['versions']] == [1]
        assert first_version['detail']['generation']['requested_count'] == 3
        refused = await runtime.client.delete(runtime.url, params=delete_params)
        assert refused.status_code == 409, refused.text
        assert refused.json()['detail']['code'] == 'CANVAS_APPROVED_GENERATION_PENDING'

        resumed = TaskWorker(runtime.sessions, client=transport)
        running = asyncio.create_task(resumed.run())
        try:
            async with asyncio.timeout(12):
                while True:
                    events = await read_canvas_events(runtime.client, assistant)
                    if any(event['type'] == 'execution.succeeded' and event['subject'] == 'generation'
                           for event in events):
                        break
                    await asyncio.sleep(0.1)
        finally:
            resumed.stopping.set()
            await running
    replayed = await runtime.client.post(canvas_chat_url(assistant) + '/turns', json=command)
    assert replayed.json() == response.receipt.json()
    replay = (await read_canvas_chat_snapshot(runtime.client, assistant)).json()['data']['history']['turns'][-1]['generation']
    assert replay['requested_count'] == 3
    assert replay['state'] == 'completed'
    assert [item['version'] for item in replay['versions']] == [1, 2, 3]
    published = (await runtime.client.get(runs)).json()['data']['runs']
    assert len(published) == 3 and published[0]['id'] == initial[0]['id']
    assert [item['run_id'] for item in replay['versions']] == [run['id'] for run in published]
    assert all(item['state'] == 'succeeded' for item in replay['versions'])
    async with scoped.session() as db:
        approvals = ApprovalService(db)
        for item in replay['versions']:
            request = await approvals.read_submitted(
                access, object_type='canvas-generation', object_id=f"explicit-three:{item['version']}",
                idempotency_key='preview:original',
            )
            assert request is not None
            decision, = await approvals.list_decisions(access, request.id)
            receipt = await CanvasGenerationApprovals(db).read_receipt(access, decision.id)
            assert receipt.admission is not None
            assert (receipt.admission.run_id, receipt.generation_request_id) == (item['run_id'], item['request_id'])
    final_events = await read_canvas_events(runtime.client, assistant)
    assert any(event['type'] == 'execution.succeeded' and event['subject'] == 'generation'
               and len(event['detail']['generation']['versions']) == 3 for event in final_events)
    assert execution_inputs == ['Frozen prompt'] * 3
    reset = await runtime.client.post(reset_url)
    assert reset.is_success, reset.text
    assert reset.json()['data']['history']['turns'] == []
    assert (await runtime.client.get(runs)).json()['data']['runs'] == published
    assert (await runtime.client.delete(runtime.url, params=delete_params)).is_success
    async with scoped.session() as db:
        first, second, third = [await db.get(Task, run['nodes'][0]['task_id']) for run in published]
        assert first.execution_progress['layers']['operation']['settled']['requests'] == 3
        for task in (first, second, third):
            assert task.input_snapshot['operation_root'] == first.id
            snapshot = json.dumps(task.input_snapshot, ensure_ascii=False, sort_keys=True, separators=(',', ':'))
            assert task.execution_progress['basis'] == sha256(snapshot.encode()).hexdigest()
            assert task.execution_progress['layers']['task']['settled']['requests'] == 1
            assert ('operation' in task.execution_progress['layers']) == (task is first)


@pytest.mark.asyncio
@pytest.mark.parametrize('scenario, expected_state, expected_runs', [
    ('revoked', 'failed', 0), ('replaced_member', 'failed', 0), ('unavailable', 'running', 1),
    ('approve', 'running', 1), ('reject', 'rejected', 0), ('precheck', 'failed', 0), ('edit_only', None, 0),
    ('ambiguous', None, 0),
    ('partial_group', 'rejected', 0), ('automatic', 'running', 1),
    ('layout_after_approval', 'running', 1), ('new_input_after_approval', 'reapproval_required', 0),
    ('named_match', 'running', 1), ('named_mismatch', None, 0), ('wrong_direction', None, 0),
    ('named_plain', 'running', 1),
])
async def test_generation_waits_for_a_separately_approved_edit(runtime, monkeypatch, scenario, expected_state,
                                                               expected_runs):
    async with runtime.sessions.begin() as db:
        model = await db.get(Model, runtime.model_id)
        model.capability_profile = {'tool_calling': False} if scenario == 'named_plain' else {'tool_calling': {'declaration': 'supported'}}
        db.add(ModelSettings(id=1, tenant_id='default', default_text_model_id=model.id))
        db.add(Model(id='video-model', name='sora-2', category='video', provider_id=runtime.provider_id))
    current = (await runtime.client.get(runtime.url)).json()['data']
    document = current['document']
    document['cards'].append({
        'id': 'v', 'type': 'model.video', 'model_id': None if scenario == 'precheck' else 'video-model',
        'config': {'ratio': '16:9', 'seconds': 4},
        'prompt': {'segments': [{'kind': 'text', 'id': 'p', 'text': '快速推近'}]},
    })
    if scenario == 'partial_group':
        document['cards'][-1]['prompt']['segments'].append({'kind': 'text', 'id': 'q', 'text': '保持构图'})
    if scenario.startswith('named_'):
        document['cards'].append({'id': 'other', 'type': 'model.video'})
        document['groups'] = [
            {'id': 'shot-three', 'name': '镜头三', 'card_ids': ['v']},
            {'id': 'shot-four', 'name': '镜头四', 'card_ids': ['other']},
        ]
    saved = await runtime.client.put(runtime.url, json={
        'request_id': 'add-video', 'expected_revision': current['revision'], 'document': document,
    })
    assert saved.status_code == 200, saved.text
    current = (await runtime.client.get(runtime.url)).json()['data']
    endpoint, _, query = runtime.url.partition('?')
    suffix = '?' + query if query else ''
    assistant = endpoint + '/assistant' + suffix
    decision = canvas_chat_action_url(runtime.url, '/proposals/edit-one')
    runs = endpoint + '/runtime' + suffix
    if scenario in ('automatic', 'named_match', 'named_mismatch', 'wrong_direction', 'edit_only'):
        preference = await runtime.client.patch(endpoint + '/assistant/approval' + suffix,
                                                json={'approval_mode': 'automatic'})
        assert preference.status_code == 200, preference.text
    original_send = httpx.AsyncClient.send

    async def respond(client, request, **kwargs):
        if request.url.host != 'frozen.test':
            return await original_send(client, request, **kwargs)
        body = json.loads(request.content)
        if any('独立的画布审批复核员' in item['content'] for item in body['messages'] if item['role'] == 'system'):
            assert not body.get('tools')
            return httpx.Response(200, request=request, json={
                'id': 'independent-review', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
                'choices': [{'index': 0, 'finish_reason': 'stop', 'message': {'role': 'assistant',
                    'content': '{"decision":"approve","reason":"用户明确指定了原操作"}'}}],
            })
        if scenario == 'named_plain':
            assert not body.get('tools')
            document = json.loads(body['messages'][-1]['content'].split('本轮画布参考数据：\n', 1)[1].split('\n\n用户请求：', 1)[0])
            assert document['target_card_ids'] == ['v']
            content = json.dumps({'reply': '等你批准运镜', 'groups': [{'title': '运镜', 'changes': [
                {'kind': 'edit_field', 'change': {'card_id': 'v', 'text': '缓慢推近',
                  'target': {'kind': 'video_prompt_segment', 'segment_id': 'p'}}},
            ]}]})
            return httpx.Response(200, request=request, json={
                'id': 'plain-edit', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
                'choices': [{'index': 0, 'finish_reason': 'stop', 'message': {'role': 'assistant', 'content': content}}],
            })
        results = [item for item in body['messages'] if item['role'] == 'tool']
        if len(results) < 2:
            name = 'read_canvas' if not results else 'preview_canvas_changes'
            args = {} if not results else {'card_id': 'v', 'text': '缓慢推近',
                'target': {'kind': 'video_prompt_segment', 'segment_id': 'p'}}
            if results and scenario == 'wrong_direction':
                args['text'] = '后拉'
            if results:
                groups = [{'title': '运镜', 'changes': [{'kind': 'edit_field', 'change': args}]}]
                if scenario == 'partial_group':
                    alternate = {**args, 'text': '换成大特写',
                                 'target': {'kind': 'video_prompt_segment', 'segment_id': 'q'}}
                    groups.append({'title': '构图', 'changes': [{'kind': 'edit_field', 'change': alternate}]})
                args = {'groups': groups}
            message = {'role': 'assistant', 'tool_calls': [{'id': name, 'type': 'function',
                'function': {'name': name, 'arguments': json.dumps(args)}}]}
        else:
            message = {'role': 'assistant', 'content': '已给出修改建议'}
        return httpx.Response(200, request=request, json={
            'id': 'answer', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
            'choices': [{'index': 0, 'finish_reason': 'tool_calls' if len(results) < 2 else 'stop', 'message': message}],
        })

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    sent = await observe_canvas_turn(runtime.client, assistant, json={
        'request_id': 'edit-one',
        'text': {'edit_only': '把推近放慢', 'named_match': '把镜头三的推近放慢并生成一版',
                 'named_mismatch': '把镜头四的推近放慢，生成一版',
                 'named_plain': '把镜头三的推近放慢并生成一版',
                 'wrong_direction': '把这张卡的推近放慢'}.get(scenario, '把推近放慢，生成一版'),
        'context': {'draft': current['document'], 'revision': current['revision'], 'scope': 'auto' if scenario == 'named_plain' else 'selection',
                    'card_ids': ['other'] if scenario == 'named_plain' else ['v', 'm'] if scenario == 'ambiguous' else ['v']},
    })
    assert sent.receipt.status_code == 202, sent.receipt.text
    assert sent.detail['proposal']['state'] == 'pending'
    assert sent.detail['automatic_approval'] is False
    generation = sent.detail['generation']
    if scenario == 'ambiguous':
        assert '请选择一张生成卡' in sent.detail['reply']
    if scenario in ('ambiguous', 'edit_only', 'named_mismatch', 'wrong_direction'):
        assert generation is None
    else:
        assert generation['state'] == 'waiting_approval'

    async with httpx.AsyncClient() as transport:
        worker = TaskWorker(runtime.sessions, client=transport, limits=WorkerLimits(submit=0))
        try:
            if scenario in ('named_mismatch', 'wrong_direction'):
                refused = await runtime.client.post(decision, json={
                    'action': 'approve', 'expected_revision': current['revision'], 'approval_mode': 'automatic',
                })
                assert refused.status_code == 409, refused.text
                await worker.tick()
                assert (await runtime.client.get(runs)).json()['data']['runs'] == []
                assert (await runtime.client.get(runtime.url)).json()['data']['revision'] == current['revision']
                return
            await worker.tick()
            assert (await runtime.client.get(runs)).json()['data']['runs'] == []
            action = 'reject' if scenario == 'reject' else 'approve'
            choice = {'action': action, 'expected_revision': current['revision']}
            if scenario in ('automatic', 'named_match', 'edit_only'):
                refused = await runtime.client.post(decision, json={**choice, 'approval_mode': 'automatic'})
                assert refused.status_code == 409, refused.text
                assert (await runtime.client.get(runs)).json()['data']['runs'] == []
                assert (await runtime.client.get(runtime.url)).json()['data']['revision'] == current['revision']
            if scenario in ('partial_group', 'named_plain'):
                choice['group_ids'] = ['1']
            if scenario == 'approve':
                from app.api.identity import current_principal
                from app.api.permissions import get_permission_policy
                from app.core.permissions import ProjectAccess, ProjectPermissionPolicy
                class BothOperators(ProjectPermissionPolicy):
                    async def access_for(self, principal, project_id):
                        return ProjectAccess.OPERATE
                runtime.app.dependency_overrides[get_permission_policy] = BothOperators
                from app.core.identity import Principal, UserIdentity, TenantMembership
                runtime.app.dependency_overrides[current_principal] = lambda: Principal(
                    user=UserIdentity(user_id='other', display_name='Other'),
                    membership=TenantMembership(tenant_id='default', is_tenant_admin=True))
                try:
                    denied = await runtime.client.post(decision, json=choice)
                    assert denied.status_code == 403, denied.text
                    assert (await runtime.client.get(runtime.url)).json()['data']['revision'] == current['revision']
                finally:
                    del runtime.app.dependency_overrides[current_principal]
                    del runtime.app.dependency_overrides[get_permission_policy]
            confirmed = await runtime.client.post(decision, json=choice)
            assert confirmed.status_code == 200, confirmed.text
            if scenario == 'partial_group':
                assert confirmed.json()['data']['generation']['state'] == 'waiting_approval'
                await worker.tick()
                assert (await runtime.client.get(runs)).json()['data']['runs'] == []
                revision = confirmed.json()['data']['receipt']['revision']
                rejected = await runtime.client.post(decision, json={
                    'action': 'reject', 'expected_revision': revision, 'group_ids': ['2'],
                })
                assert rejected.status_code == 200, rejected.text
                assert rejected.json()['data']['generation']['state'] == 'rejected'
            if scenario in ('layout_after_approval', 'new_input_after_approval'):
                updated = (await runtime.client.get(runtime.url)).json()['data']
                if scenario == 'layout_after_approval':
                    updated['document']['groups'] = [{'id': 'layout', 'name': '展示编组', 'card_ids': ['v']}]
                else:
                    updated['document']['cards'][-1]['prompt']['segments'][0]['text'] = '独立修改后的文本'
                moved = await runtime.client.put(runtime.url, json={
                    'request_id': 'edit-after-approval', 'expected_revision': updated['revision'],
                    'document': updated['document'],
                })
                assert moved.status_code == 200, moved.text
            if scenario in ('revoked', 'replaced_member', 'unavailable'):
                from app.core.identity import IdentityUnavailable, InvalidMembership, SingleUserIdentityProvider
                from app.core.permissions import SingleUserPermissionPolicy

                class ChangedMembership(SingleUserIdentityProvider):
                    async def resolve(self, **binding):
                        if scenario == 'replaced_member':
                            raise InvalidMembership
                        if scenario == 'unavailable':
                            raise IdentityUnavailable
                        return await super().resolve(**binding)

                class ReadOnly(SingleUserPermissionPolicy):
                    async def allows(self, principal, action, resource):
                        return action == 'read'

                resumed = TaskWorker(runtime.sessions, client=transport, limits=WorkerLimits(submit=0),
                                     identity_provider=ChangedMembership(), policy=ReadOnly())
                try:
                    await resumed.tick()
                    assert (await runtime.client.get(runs)).json()['data']['runs'] == []
                finally:
                    resumed.text_pool.shutdown(wait=False)
            await worker.tick()
            await worker.tick()
            response = await read_canvas_chat_snapshot(runtime.client, assistant)
            generation = response.json()['data']['history']['turns'][0]['generation']
            assert (generation and generation['state']) == expected_state
            published = (await runtime.client.get(runs)).json()['data']['runs']
            assert len(published) == expected_runs
            if published:
                observed = published[0]['nodes'][0]['basis']['input']['text']
                assert observed == '缓慢推近'
            if expected_state in ('failed', 'reapproval_required'):
                assert generation['error']
            if scenario == 'new_input_after_approval':
                difference = generation['changed_input']
                assert difference['before']['text'] == '缓慢推近'
                assert difference['after']['text'] == '独立修改后的文本'
                approve_url = canvas_chat_action_url(runtime.url, '/generations/edit-one/approval')
                body = {'revision': difference['revision'], 'basis_hash': difference['basis_hash'],
                        'decision_id': 'changed-input'}
                accepted = await runtime.client.post(approve_url, json=body)
                assert accepted.status_code == 200, accepted.text
                assert (await runtime.client.post(approve_url, json=body)).json() == accepted.json()
                await worker.tick()
                after = (await runtime.client.get(runs)).json()['data']['runs']
                assert len(after) == 1
                assert after[0]['nodes'][0]['basis']['input']['text'] == '独立修改后的文本'
                await runtime.client.post(endpoint + f"/runs/{after[0]['id']}/cancel" + suffix)
            if published:
                await runtime.client.post(endpoint + f"/runs/{published[0]['id']}/cancel" + suffix)
        finally:
            worker.text_pool.shutdown(wait=False)


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['independent'], indirect=True)
@pytest.mark.parametrize('scenario', ['unavailable', 'combination', 'declaration', 'parameter', 'replacement'])
async def test_assistant_video_authorizes_actual_reference_inputs(runtime, image_storage, monkeypatch, scenario):
    from app.api.v1.routes.studio.files import router

    runtime.app.include_router(router, prefix='/files')
    async with runtime.sessions.begin() as db:
        (await db.get(Model, runtime.model_id)).capability_profile = {'tool_calling': {'declaration': 'supported'}}
        settings = await db.get(ModelSettings, 1)
        if settings is None:
            settings = ModelSettings(id=1, tenant_id='default')
            db.add(settings)
        settings.default_text_model_id = runtime.model_id
        db.add(Provider(tenant_id='default', id='video-provider', provider_key='kling', name='Kling fixture',
                        api_key='video-private-key', base_url='https://video.test'))
        await db.flush()
        db.add_all([
            Model(id='omni', name='kling-3.0', category='video', provider_id='video-provider', capability_profile={
                'video_modes': {'text_to_video': {'ratios': ['9:16'], 'supported': False}},
            }),
            Model(id='turbo', name='kling-3.0-turbo', category='video', provider_id='video-provider'),
        ])

    card = {'id': 'video', 'type': 'model.video', 'model_id': 'omni', 'config': {'ratio': '16:9', 'seconds': 5},
            'prompt': {'segments': [{'id': 'body', 'kind': 'text', 'text': '沈雁秋转身'}]}}
    document = runtime.document
    document.update(cards=[card], edges=[], input_order={})
    if scenario == 'parameter':
        card['config']['seed'] = 123
    if scenario in ('unavailable', 'combination', 'replacement'):
        upload = await runtime.client.post('/files/upload', files={'file': ('subject.png', b'first-image', 'image/png')},
            data={'project_id': runtime.project_id, 'usage_kind': 'canvas_upload', 'source_ref': runtime.canvas_id})
        assert upload.status_code == 201, upload.text
        file_id = upload.json()['data']['id']
        source = {'canvas_id': runtime.canvas_id, 'card_id': 'actor', 'port_id': 'image', 'position': 0}
        card['input_bindings'] = [{'id': 'subject', 'input_port': 'subject_image', 'subject_name': '沈雁秋', 'source': source}]
        document['cards'].append({'id': 'actor', 'type': 'content.image', 'file_id': file_id})
        document['edges'].append({'id': 'subject-edge', 'source_card': 'actor', 'source_port': 'image',
                                  'target_card': 'video', 'target_port': 'subject_image'})
        document['input_order'] = {'video': {'subject_image': ['subject-edge']}}
        if scenario == 'combination':
            card['input_bindings'].append({'id': 'first', 'input_port': 'first_frame', 'source': source})
            document['edges'].append({'id': 'first-edge', 'source_card': 'actor', 'source_port': 'image',
                                      'target_card': 'video', 'target_port': 'first_frame'})
            document['input_order']['video']['first_frame'] = ['first-edge']
    save = await runtime.client.put(runtime.url, json={'request_id': 'save-video', 'expected_revision': 1, 'document': document})
    assert save.status_code == 200, save.text
    if scenario == 'unavailable':
        card['model_id'] = 'turbo'
        save = await runtime.client.put(runtime.url, json={'request_id': 'switch-video', 'expected_revision': 2, 'document': document})
        assert save.status_code == 200, save.text

    requests = []
    original_send = httpx.AsyncClient.send

    async def respond(client, request, **kwargs):
        if request.url.host == 'video.test':
            requests.append((request.url.path, json.loads(request.content)))
            if scenario == 'unavailable':
                return httpx.Response(400, request=request, json={'message': 'fixture rejected'})
            return httpx.Response(200, request=request, json={'code': 0, 'data': {'id': 'video-fixture'}})
        if request.url.host != 'frozen.test':
            return await original_send(client, request, **kwargs)
        body = json.loads(request.content)
        return httpx.Response(200, request=request, json={
            'id': 'answer', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
            'choices': [{'index': 0, 'finish_reason': 'stop', 'message': {'role': 'assistant', 'content': '已收到'}}],
        })

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    current = (await runtime.client.get(runtime.url)).json()['data']
    sent = await observe_canvas_turn(runtime.client, runtime.url + '/assistant', json={
        'request_id': 'assistant-video', 'text': '生成两版' if scenario == 'unavailable' else '生成一版', 'context': {
            'draft': current['document'], 'revision': current['revision'], 'scope': 'selection', 'card_ids': ['video'],
        },
    })
    assert sent.receipt.status_code == 202, sent.receipt.text
    generation = sent.detail['generation']
    async with httpx.AsyncClient() as transport:
        worker = TaskWorker(runtime.sessions, client=transport)
        try:
            if scenario == 'replacement':
                assert generation['state'] == 'queued', generation
                replacement = await runtime.client.post('/files/upload',
                    files={'file': ('new.png', b'new-image', 'image/png')},
                    data={'project_id': runtime.project_id, 'usage_kind': 'canvas_upload', 'source_ref': runtime.canvas_id})
                assert replacement.status_code == 201, replacement.text
                new_id = replacement.json()['data']['id']
                assert new_id != file_id
                current['document']['cards'][1]['file_id'] = new_id
                saved = await runtime.client.put(runtime.url, json={'request_id': 'replace-source',
                    'expected_revision': current['revision'], 'document': current['document']})
                assert saved.status_code == 200, saved.text
                await worker.tick()
                await asyncio.gather(*worker.jobs.values())
                refreshed = (await read_canvas_chat_snapshot(runtime.client, runtime.url + '/assistant')).json()
                held = refreshed['data']['history']['turns'][-1]['generation']
                assert held['state'] == 'reapproval_required', held
                difference = held['changed_input']
                assert difference['before']['media'][0]['file_id'] == file_id
                assert difference['after']['media'][0]['file_id'] == new_id
                approval = canvas_chat_action_url(runtime.url, '/generations/assistant-video/approval')
                expanded = await runtime.client.post(approval, json={'revision': difference['revision'],
                    'basis_hash': difference['basis_hash'], 'decision_id': 'extra', 'requested_count': 2})
                assert expanded.status_code == 422, expanded.text
                assert not requests and (await runtime.client.get(runtime.url + '/runtime')).json()['data']['runs'] == []
                return
            if scenario == 'unavailable':
                assert generation['state'] == 'reapproval_required', generation
                assert any('沈雁秋' in item for item in generation['omitted_references'])
                assert 'video-private-key' not in json.dumps(generation)
                await worker.tick()
                assert not requests and (await runtime.client.get(runtime.url + '/runtime')).json()['data']['runs'] == []
                difference = generation['changed_input']
                approval = canvas_chat_action_url(runtime.url, '/generations/assistant-video/approval')
                consent = {'revision': difference['revision'], 'basis_hash': difference['basis_hash'], 'decision_id': 'first'}
                original = await runtime.client.post(approval, json=consent)
                assert original.status_code == 200 and original.json()['data']['state'] == 'queued', original.text
                current['document']['cards'][0]['config']['seconds'] = 7
                saved = await runtime.client.put(runtime.url, json={'request_id': 'change-preview',
                    'expected_revision': current['revision'], 'document': current['document']})
                assert saved.status_code == 200, saved.text
                await worker.tick()
                await asyncio.gather(*worker.jobs.values())
                refreshed = (await read_canvas_chat_snapshot(runtime.client, runtime.url + '/assistant')).json()
                generation = refreshed['data']['history']['turns'][-1]['generation']
                assert generation['state'] == 'reapproval_required', generation
                assert not requests
                difference = generation['changed_input']
                consent = {'revision': difference['revision'], 'basis_hash': difference['basis_hash'], 'decision_id': 'refreshed'}
                accepted = await runtime.client.post(approval, json=consent)
                assert accepted.status_code == 200 and accepted.json()['data']['state'] == 'queued', accepted.text
                assert (await runtime.client.post(approval, json=consent)).json() == accepted.json()
            elif scenario == 'parameter':
                assert generation['state'] == 'reapproval_required', generation
                assert not generation['omitted_references']
                assert any('随机种子' in item for item in generation['omitted_parameters'])
                assert generation['changed_input']['requires_parameter_confirmation']
                await worker.tick()
                assert not requests and (await runtime.client.get(runtime.url + '/runtime')).json()['data']['runs'] == []
                difference = generation['changed_input']
                approval = canvas_chat_action_url(runtime.url, '/generations/assistant-video/approval')
                accepted = await runtime.client.post(approval, json={
                    'revision': difference['revision'], 'basis_hash': difference['basis_hash'], 'decision_id': 'seed',
                })
                assert accepted.status_code == 200 and accepted.json()['data']['state'] == 'queued', accepted.text
            else:
                assert generation['state'] == 'queued', generation
                if scenario == 'combination':
                    assert any('首帧' in item for item in generation['omitted_references'])
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
            if scenario == 'unavailable':
                for _ in range(4):
                    await worker.tick()
                    await asyncio.gather(*worker.jobs.values())
                    if len(requests) == 2:
                        break
        finally:
            worker.text_pool.shutdown(wait=False)
    if scenario == 'unavailable':
        assert len(requests) == 2
        for path, body in requests:
            assert path.endswith('/text-to-video/kling-3.0-turbo')
            assert body['prompt'] == '沈雁秋转身' and body['settings']['duration'] == 7
    else:
        (path, body), = requests
        if scenario == 'combination':
            assert path.endswith('/omni-video/kling-3.0-omni')
            assert [item['type'] for item in body['contents']] == ['prompt', 'refer_image']
        else:
            assert path.endswith('/text-to-video/kling-3.0') and body['settings']['aspect_ratio'] == '16:9'
            assert 'seed' not in body['settings']
