"""Recover persisted approval and execution through both real canvas assistant routes."""

import asyncio
from contextlib import asynccontextmanager
import json
from uuid import uuid4

import httpx
import pytest

from app.models.llm import Model, Provider
from app.services.generation_canvas import approved_edits, assistant_versioned_approval
from app.services.generation_canvas.errors import diagnostic
from app.services.generation_canvas.runs import canvas_runs
from app.services.task_service import TaskService
from app.task_worker import TaskWorker, WorkerLimits
from tests.canvas_urls import seed_scene_canvas
from tests.chat_events import canvas_chat_url, observe_canvas_turn, read_canvas_chat_snapshot, read_canvas_events
from tests.generation_canvas_reference_fixtures import reference_image_sources
from tests.test_generation_canvas_images import image_storage, result_png  # noqa: F401
from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # noqa: F401

_DIRECT = '晨光下缓慢推近'
_REFERENCE = '水面映出远处桥梁'
_ROLE = '小雪'


def _data(response):
    assert response.status_code == 200, response.text
    return response.json()['data']


async def _canvas(client, *, scene, native):
    suffix = uuid4().hex
    async with client.canvas_sessions.begin() as db:
        text_model = await db.get(Model, 'canvas-text')
        text_model.capability_profile = {'tool_calling': {'declaration': 'supported'}} if native else {'tool_calling': False}
        (await db.get(Provider, text_model.provider_id)).api_key = 'test-text-key'
        db.add(Provider(id=suffix, provider_key='vidu', name=suffix, api_key='test-video-key', base_url='https://video.test'))
        await db.flush()
        model_id = 'video-' + suffix
        db.add(Model(id=model_id, name='viduq2-pro', category='video', provider_id=suffix))
    response = (await seed_scene_canvas(client, '/canvases/p', json={'name': '双镜头'})
                if scene else await client.post('/canvases', json={'name': '双镜头'}))
    canvas = _data(response)
    path = f"/canvases/{canvas['id']}"
    params = {'project_id': 'p'} if scene else {}
    assert (await client.patch(path + '/assistant/model', params=params, json={'model_id': 'canvas-text'})).status_code == 200
    upload = await client.post('/files/upload', data={'usage_kind': 'canvas_upload', 'source_ref': canvas['id'], **params},
                               files={'file': ('face.png', result_png(b'controlled-image'), 'image/png')})
    assert upload.status_code == 201, upload.text
    file_id = upload.json()['data']['id']
    doc = canvas['document']
    doc['cards'] = [
        {'type': 'content.text', 'id': 'description', 'text': _REFERENCE},
        {'type': 'reference.character', 'id': 'role', 'name': _ROLE, 'image_binding': {'file_id': file_id}},
        *[{'type': 'model.video', 'id': key, 'model_id': model_id, 'config': {'ratio': '16:9', 'seconds': 5},
           'prompt': {'segments': [{'kind': 'text', 'id': 'body', 'text': description}]}}
          for key, description in [('direct', _DIRECT), ('referenced', _REFERENCE)]],
    ]
    reference_image_sources(doc)
    _data(await client.put(path, params=params, json={'request_id': 'setup', 'expected_revision': canvas['revision'],
                                                          'document': doc}))
    return canvas['id'], path, params, file_id


def _control_model(monkeypatch, native):
    groups = [
        {'title': '直写正文的第一镜', 'changes': [
            {'kind': 'use_video_character', 'source_card': 'role', 'target_card': 'direct', 'subject_name': _ROLE},
            {'kind': 'add_card', 'reference': 'watch-note', 'card': {'kind': 'add_text_card', 'text': '监看备注'}},
        ]},
        {'title': '采用正文引用的第二镜', 'changes': [
            {'kind': 'use_video_text', 'source_card': 'description', 'target_card': 'referenced'},
            {'kind': 'use_video_character', 'source_card': 'role', 'target_card': 'referenced', 'subject_name': _ROLE},
        ]},
    ]
    original = httpx.AsyncClient.send

    async def respond(self, request, **kwargs):
        if request.url.host != 'example.test':
            return await original(self, request, **kwargs)
        messages = json.loads(request.content)['messages']
        last_user = next(item['content'] for item in reversed(messages) if item['role'] == 'user')
        reply = {'role': 'assistant', 'content': '请核对两组镜头改动。'}
        if isinstance(last_user, str) and last_user.startswith('生成一版'):
            reply = {'role': 'assistant', 'content': '已收到一版生成指令。'}
        elif not native:
            reply['content'] = json.dumps({'reply': reply['content'], 'groups': groups}, ensure_ascii=False)
        else:
            observed = {item.get('tool_call_id') for item in messages if item['role'] == 'tool'}
            if 'preview' not in observed:
                identity, name, values = ('preview', 'preview_canvas_changes', {'groups': groups}) if 'read' in observed else (
                    'read', 'read_canvas', {},
                )
                reply = {'role': 'assistant', 'tool_calls': [{'id': identity, 'type': 'function',
                    'function': {'name': name, 'arguments': json.dumps(values, ensure_ascii=False)}}]}
        return httpx.Response(200, request=request, json={
            'id': 'controlled-recovery', 'object': 'chat.completion', 'created': 1, 'model': 'canvas-text',
            'choices': [{'index': 0, 'message': reply, 'finish_reason': 'tool_calls' if 'tool_calls' in reply else 'stop'}],
        })

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)


@asynccontextmanager
async def _worker(sessions, *, client=None, submit=0):
    worker = TaskWorker(sessions, client=client, limits=WorkerLimits(submit=submit))
    try:
        yield worker
    finally:
        worker.text_pool.shutdown()


def _video_bindings(doc):
    return {card['id']: card['input_bindings'] for card in doc['cards'] if card['type'] == 'model.video'}


async def _generation_recovery(client, canvas_id, path, params, state, *, response_body=None):
    """Submit the real assistant's explicit single generation and lose the provider receipt."""
    command = {'request_id': 'generate-once', 'text': '生成一版', 'context': {
        'scope': 'selection', 'card_ids': ['direct'], 'draft': state['document'], 'revision': state['revision'],
    }}
    turn = (await observe_canvas_turn(client, path, json=command)).detail
    assert turn['generation']['requested_count'] == 1
    submitted = []

    def provider(request):
        assert request.url.host == 'video.test' and request.method == 'POST'
        submitted.append(json.loads(request.content))
        if response_body is not None:
            return httpx.Response(200, json=response_body)
        raise httpx.ReadTimeout('provider accepted but reply was lost', request=request)

    async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as transport:
        async with _worker(client.canvas_sessions, client=transport, submit=1) as worker:
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
        unknown = (_data(await read_canvas_chat_snapshot(client, path, params=params))['history'])['turns'][-1]['generation']
        original, = unknown['versions']
        assert original['state'] == ('failed' if response_body is not None else 'unknown'), unknown
        if response_body is None:
            refused = await client.post(canvas_chat_url(path) + '/reset', params=params)
            assert refused.status_code == 409, refused.text
            assert refused.json()['detail']['code'] == 'CANVAS_TASK_BUSY'
        async with _worker(client.canvas_sessions, client=transport, submit=1) as restarted:
            async with client.canvas_sessions.begin() as db:
                await TaskService(db).interrupt_previous_workers(worker_id=restarted.worker_id)
            await restarted.tick()
            await asyncio.gather(*restarted.jobs.values())
        assert (await observe_canvas_turn(client, path, json=command)).receipt.status_code == 202
        persisted = (_data(await read_canvas_chat_snapshot(client, path, params=params))['history'])['turns'][-1]['generation']
        assert persisted['versions'] == [original]
    assert len(submitted) == 1
    assert submitted[0]['prompt'].count(_DIRECT) == 1
    async with client.canvas_sessions() as db:
        accepted = await canvas_runs(db, params.get('project_id')).read_receipt(canvas_id, original['request_id'])
        assert accepted.run_id == original['run_id'] and len(accepted.task_ids) == 1


@pytest.mark.asyncio
@pytest.mark.parametrize(('canvas_client', 'scene', 'loss'), [
    pytest.param(database, scene, loss, id=f"{database or 'sqlite'}-{'scene' if scene else 'free'}-{loss}")
    for database, scene, loss in (
        (None, False, 'before'), (None, False, 'after'), (None, False, 'stale'), (None, False, 'execution-failure'),
        (None, True, 'before'), (None, True, 'after'), (None, True, 'stale'),
        ('mysql', False, 'before'), ('mysql', True, 'after'),
    )
], indirect=['canvas_client'])
async def test_approval_and_receipt_recover_after_disconnect(canvas_client, image_storage, monkeypatch, scene, loss):
    client = canvas_client
    canvas_id, path, params, file_id = await _canvas(client, scene=scene, native=not scene)
    _control_model(monkeypatch, not scene)
    before = _data(await client.get(path, params=params))
    turn = (await observe_canvas_turn(client, path, json={
        'request_id': 'two-shots', 'text': '采用角色图并调整两个镜头的输入',
        'context': {'scope': 'canvas', 'revision': before['revision'], 'draft': before['document']},
    })).detail
    first, second = turn['proposal']['groups']
    assert [first['state'], second['state']] == ['pending', 'pending']
    assert 'groups' not in turn['reply']
    cursor = (_data(await read_canvas_chat_snapshot(client, path, params=params))['history'])['cursor']
    approval_path = canvas_chat_url(path) + '/proposals/two-shots'
    choice = {'action': 'approve', 'expected_revision': before['revision'], 'group_ids': [first['id']],
              'decision_id': 'first-choice'}
    execute = assistant_versioned_approval.execute_assistant_edit_request

    async def lose_connection(*args, **kwargs):
        if loss == 'after':
            await execute(*args, **kwargs)
        raise httpx.ReadError('the original assistant HTTP connection closed')

    with monkeypatch.context() as fault:
        fault.setattr(assistant_versioned_approval, 'execute_assistant_edit_request', lose_connection)
        with pytest.raises(httpx.ReadError, match='connection closed'):
            await client.post(approval_path, params=params, json=choice)

    intermediate = _data(await client.get(path, params=params))
    assert intermediate['revision'] == before['revision'] + (loss == 'after')
    if loss != 'after':
        signed = _data(await read_canvas_chat_snapshot(client, path, params=params))['history']['turns'][-1]
        approval, = signed['approval_audit']
        assert approval['outcome'] == 'approved' and approval['group_ids'] == [first['id']]
    if loss == 'stale':
        next(card for card in intermediate['document']['cards'] if card['id'] == 'role')['name'] = '用户修改的角色名'
        _data(await client.put(path, params=params, json={'request_id': 'manual-source-edit',
            'expected_revision': intermediate['revision'], 'document': intermediate['document']}))

    with monkeypatch.context() as fault:
        if loss == 'execution-failure':
            class UnavailableWriter:
                @staticmethod
                async def submit(*args, **kwargs):
                    raise diagnostic('CANVAS_WRITE_UNAVAILABLE', '保存服务不可用', {}, status=503)
            fault.setattr(approved_edits, 'canvas_edits', lambda *args: UnavailableWriter())
        async with _worker(client.canvas_sessions) as recreated:
            await recreated.tick()
    history = _data(await read_canvas_chat_snapshot(client, path, params=params))['history']
    recovered = history['turns'][-1]
    replay = _data(await client.post(approval_path, params=params, json=choice))
    events = await read_canvas_events(client, path, after=cursor)
    assert sum(event['type'] == 'approval.decided' and event['group_ids'] == [first['id']] for event in events) == 1
    if loss == 'execution-failure':
        assert not replay['conflicts'] and not replay['receipt']
        assert any(audit['outcome'] == 'failed' and audit['group_ids'] == [first['id']]
                   for audit in recovered['approval_audit'])
        assert any('保存服务不可用' in issue['message'] for issue in recovered['proposal_issues'])
        assert sum(event['type'] == 'execution.failed' for event in events) == 1
        assert not _video_bindings(replay['canvas']['document'])['direct']
        return
    if loss == 'stale':
        assert [group['state'] for group in recovered['proposal']['groups']] == ['superseded', 'pending']
        assert not replay['receipt'] and replay['conflicts']
        assert any(audit['outcome'] == 'conflict' and audit['group_ids'] == [first['id']]
                   for audit in recovered['approval_audit'])
        assert any('冲突' in issue['message'] for issue in recovered['proposal_issues'])
        assert sum(event['type'] == 'execution.blocked' for event in events) == 1
        unchanged = replay['canvas']['document']
        assert not _video_bindings(unchanged)['direct']
        assert next(card['name'] for card in unchanged['cards'] if card['id'] == 'role') == '用户修改的角色名'
        return

    assert [group['state'] for group in recovered['proposal']['groups']] == ['applied', 'pending']
    assert replay['receipt']['revision'] == before['revision'] + 1
    assert sum(event['type'] == 'execution.succeeded' for event in events) == 1
    after_first = replay['canvas']['document']
    assert {key: len(items) for key, items in _video_bindings(after_first).items()} == {'direct': 1, 'referenced': 0}
    assert sum(card.get('text') == '监看备注' for card in after_first['cards']) == 1
    again = _data(await client.post(approval_path, params=params, json=choice))
    assert again['receipt'] == replay['receipt'] and again['canvas']['document'] == after_first

    second_choice = {**choice, 'group_ids': [second['id']], 'decision_id': 'second-choice'}
    second_result = _data(await client.post(approval_path, params=params, json=second_choice))
    final = second_result['canvas']
    stored = _data(await client.get(path, params=params))
    assert final['document'] == stored['document']
    doc = stored['document']
    bindings = _video_bindings(doc)
    assert {key: len(items) for key, items in bindings.items()} == {'direct': 1, 'referenced': 2}
    assert {item['source']['card_id'] for item in bindings['referenced']} == {'description', 'role'}
    assert {item['source']['card_id'] for item in bindings['direct']} == {'role'}
    assert {(edge['source_card'], edge['target_card'], edge['target_port']) for edge in doc['edges']} >= {
        ('role', 'direct', 'subject_image'), ('role', 'referenced', 'subject_image'), ('description', 'referenced', 'text'),
    }
    for card_id, description in [('direct', _DIRECT), ('referenced', _REFERENCE)]:
        compiled = _data(await client.get(path + f'/cards/{card_id}/compile', params=params))
        assert compiled['can_run'] and compiled['text'].count(description) == 1, compiled
        subject, = compiled['video_media']['subjects']
        assert subject['name'] == _ROLE and [item['file_id'] for item in subject['media']] == [file_id]
    for decision, expected in ((choice, replay['receipt']), (second_choice, second_result['receipt'])):
        repeated = _data(await client.post(approval_path, params=params, json=decision))
        assert repeated['receipt'] == expected and repeated['canvas']['document'] == doc
    if not scene and loss == 'after':
        await _generation_recovery(client, canvas_id, path, params, stored)


@pytest.mark.asyncio
@pytest.mark.parametrize('scene', [False, True])
async def test_reset_keeps_the_applied_group_and_file_use(canvas_client, monkeypatch, scene):
    client = canvas_client
    _, path, params, file_id = await _canvas(client, scene=scene, native=not scene)
    _control_model(monkeypatch, not scene)
    before = _data(await client.get(path, params=params))
    turn = (await observe_canvas_turn(client, path, json={
        'request_id': 'two-shots', 'text': '采用角色图并调整两个镜头的输入',
        'context': {'scope': 'canvas', 'revision': before['revision'], 'draft': before['document']},
    })).detail
    first, second = turn['proposal']['groups']
    session = canvas_chat_url(path)
    choice = {'action': 'approve', 'expected_revision': before['revision'], 'group_ids': [first['id']],
              'decision_id': 'first-choice'}
    approval = session + '/proposals/two-shots'
    result = _data(await client.post(approval, params=params, json=choice))
    saved = result['canvas']
    assert saved['revision'] == before['revision'] + 1
    assert len(_video_bindings(saved['document'])['direct']) == 1
    usages = _data(await client.get('/files/' + file_id))['usages']
    assert any(item['usage_kind'] == 'canvas_content' for item in usages)
    cleared = _data(await client.post(session + '/reset', params=params))
    assert cleared['history']['turns'] == []
    for old in (choice, {**choice, 'group_ids': [second['id']], 'decision_id': 'second-choice'}):
        assert (await client.post(approval, params=params, json=old)).status_code == 409
    async with _worker(client.canvas_sessions) as worker:
        await worker.tick()
    assert _data(await read_canvas_chat_snapshot(client, path, params=params)) == cleared
    current = _data(await client.get(path, params=params))
    assert current['document'] == saved['document'] and current['revision'] == saved['revision']
    assert _data(await client.get('/files/' + file_id))['usages'] == usages


@pytest.mark.asyncio
@pytest.mark.parametrize('response_body', [{'status': 'submitted'}, {'task_id': 'x' * 256}])
async def test_completed_provider_reply_without_usable_id_is_terminal(canvas_client, monkeypatch, response_body):
    canvas_id, path, params, _ = await _canvas(canvas_client, scene=False, native=True)
    _control_model(monkeypatch, True)
    state = _data(await canvas_client.get(path, params=params))
    await _generation_recovery(canvas_client, canvas_id, path, params, state, response_body=response_body)


@pytest.mark.asyncio
@pytest.mark.parametrize('scene', [False, True])
@pytest.mark.parametrize('canvas_client', [None, 'mysql'], indirect=True)
async def test_send_the_exact_visible_read_only_preview(canvas_client, monkeypatch, scene):
    canvas_id, path, params, _ = await _canvas(canvas_client, scene=scene, native=not scene)
    _control_model(monkeypatch, not scene)
    original = _data(await canvas_client.get(path, params=params))
    context = {'scope': 'canvas', 'revision': original['revision'], 'draft': original['document']}
    plan = (await observe_canvas_turn(canvas_client, path, json={
        'request_id': 'preview-only', 'text': '只给方案，先不要写入画布', 'context': context,
    })).detail
    assert plan['proposal'] is None
    preview = plan['preview']
    assert len(preview['proposal']['groups']) == 2
    assert _data(await canvas_client.get(path, params=params)) == original
    assert (_data(await read_canvas_chat_snapshot(canvas_client, path, params=params))['history'])['turns'][-1]['preview'] == preview
    assert (await canvas_client.post(canvas_chat_url(path) + '/proposals/preview-only', params=params, json={
        'action': 'approve', 'expected_revision': original['revision'], 'group_ids': ['1'],
    })).status_code == 404
    command = {'request_id': 'submit-preview', 'text': '送审', 'submit_preview_id': preview['id'], 'context': context}
    submitted = (await observe_canvas_turn(canvas_client, path, json=command)).detail
    assert submitted['proposal'] == preview['proposal']
    assert submitted['submitted_preview_id'] == preview['id']
    assert (await observe_canvas_turn(canvas_client, path, json=command)).detail == submitted
    assert _data(await canvas_client.get(path, params=params)) == original
    second = (await observe_canvas_turn(canvas_client, path, json={
        'request_id': 'stale-preview', 'text': '只给方案，先不要写入画布', 'context': context,
    })).detail['preview']
    document = {**context['draft'], 'name': '用户新保存的版本'}
    _data(await canvas_client.put(path, params=params, json={'request_id': 'new-version',
        'expected_revision': original['revision'], 'document': document}))
    stale = await observe_canvas_turn(canvas_client, path, json={
        **command, 'request_id': 'submit-stale', 'submit_preview_id': second['id'],
    })
    assert stale.receipt.status_code == 409 and '重新预演' in stale.receipt.json()['detail']


@pytest.mark.asyncio
@pytest.mark.parametrize('scene', [False, True])
async def test_text_model_reads_actual_compiled_input_before_answering(canvas_client, monkeypatch, scene):
    _, path, params, _ = await _canvas(canvas_client, scene=scene, native=False)
    original_send = httpx.AsyncClient.send
    requests = []

    async def respond(self, request, **kwargs):
        if request.url.host != 'example.test':
            return await original_send(self, request, **kwargs)
        messages = json.loads(request.content)['messages']
        requests.append(messages)
        if len(requests) == 1:
            reply = '{"input_check":{"card_id":"direct"}}'
        else:
            assert _DIRECT in messages[-1]['content'] and 'can_run' in messages[-1]['content']
            reply = f'实际输入使用「{_DIRECT}」。'
        return httpx.Response(200, request=request, json={
            'id': 'controlled-read', 'object': 'chat.completion', 'created': 1, 'model': 'canvas-text',
            'choices': [{'index': 0, 'message': {'role': 'assistant', 'content': reply}, 'finish_reason': 'stop'}],
        })

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    state = _data(await canvas_client.get(path, params=params))
    turn = (await observe_canvas_turn(canvas_client, path, json={
        'request_id': 'input-query', 'text': '只检查第一镜实际生成输入，不要写入画布', 'context': {
            'scope': 'canvas', 'revision': state['revision'], 'draft': state['document'],
        },
    })).detail
    assert len(requests) == 2, (turn['reply'], turn['proposal_issues'])
    assert turn['reply'] == f'实际输入使用「{_DIRECT}」。'
    assert turn['proposal'] is None
    assert _data(await canvas_client.get(path, params=params)) == state
