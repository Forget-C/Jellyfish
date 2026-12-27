"""Canvas assistant reset through the shared interaction session interface."""
import asyncio
import json

import httpx
import pytest

from app.api.identity import get_identity_provider
from app.api.permissions import get_permission_policy
from app.models.canvas_assistant import (
    CanvasAssistantPreview, CanvasAssistantQueuedMessage, CanvasAssistantSession, CanvasAssistantTurn,
)
from app.models.llm import Model, ModelSettings, Provider
from app.models.task import Task
from app.schemas.generation_canvas import TextContentCard
from app.services.approval import ApprovalAccess, ApprovalScope, ApprovalService
from app.services.generation_canvas.approved_edits import CanvasEditApprovals, advance_approved_canvas_edits
from app.services.generation_canvas.edits import CanvasEditGroup, canvas_edits
from tests.canvas_urls import append_canvas_path, canvas_url, seed_scene_canvas
from tests.chat_events import canvas_chat_url, observe_canvas_turn, read_canvas_events, wait_for_chat_event
from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # pylint: disable=unused-import


@pytest.mark.asyncio
@pytest.mark.parametrize('scene_owned', [False, True])
@pytest.mark.parametrize('canvas_client', ['foreign-keys'], indirect=True)
@pytest.mark.parametrize('lost', [False, True])
async def test_reset_replaces_the_conversation_in_both_canvas_kinds(canvas_client, monkeypatch, scene_owned, lost):
    prompts = []
    compacting, release_compaction = asyncio.Event(), asyncio.Event()
    summary_calls = 0
    real_send = httpx.AsyncClient.send

    async def respond(client, request, **kwargs):
        nonlocal summary_calls
        if request.url.host != 'example.test':
            return await real_send(client, request, **kwargs)
        body = json.loads(request.content)
        prompts.append(body['messages'])
        text = '新的答复'
        if body['messages'][0]['content'].startswith('压缩较早的对话'):
            summary_calls += 1
            text = '旧摘要'
            if summary_calls == 2:
                compacting.set()
                await release_compaction.wait()
                if lost:
                    raise httpx.ReadTimeout('lost', request=request)
        return httpx.Response(200, request=request, json={
            'id': 'answer', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
            'choices': [{'index': 0, 'finish_reason': 'stop', 'message': {'role': 'assistant', 'content': text}}],
        })

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    async with canvas_client.canvas_sessions.begin() as db:
        provider = await db.get(Provider, 'canvas-provider')
        provider.api_key = 'local-test-key'
        db.add(ModelSettings(id=1, default_text_model_id='canvas-text'))
    if scene_owned:
        canvas = (await seed_scene_canvas(canvas_client, '/canvases/p', json={'name': '分镜画布'})).json()['data']
        path = canvas_url(f"/canvases/p/{canvas['id']}")
    else:
        canvas = (await canvas_client.post('/canvases', json={'name': '自由画布'})).json()['data']
        path = f"/canvases/{canvas['id']}"
    assistant_url = append_canvas_path(path, '/assistant')
    session_url = canvas_chat_url(assistant_url)
    assert (await canvas_client.patch(append_canvas_path(path, '/assistant/model'), json={'model_id': 'canvas-text'})).is_success
    assert (await canvas_client.patch(append_canvas_path(path, '/assistant/approval'), json={'approval_mode': 'automatic'})).is_success
    for index in range(4):
        sent = await observe_canvas_turn(canvas_client, assistant_url, json={'request_id': f'old-{index}', 'text': f'旧对话 {index}'})
        assert sent.receipt.status_code == 202
    assert (await canvas_client.post(session_url + '/compact')).json()['data'] is True
    sent = await observe_canvas_turn(canvas_client, assistant_url, json={'request_id': 'old-4', 'text': '旧对话 4'})
    assert sent.receipt.status_code == 202
    before = (await canvas_client.get(session_url + '/snapshot')).json()['data']

    late_compaction = asyncio.create_task(canvas_client.post(session_url + '/compact'))
    try:
        await asyncio.wait_for(compacting.wait(), timeout=5)
        reset = await canvas_client.post(session_url + '/reset', headers={'X-Conversation-Generation': '0'})
    finally:
        release_compaction.set()
    late = await asyncio.wait_for(late_compaction, timeout=5)
    assert late.status_code == 409, late.text
    assert reset.is_success, reset.text
    new = reset.json()['data']
    assert new['session_id'] == canvas['id']
    assert new['conversation_generation'] == new['history']['conversation_generation'] == 1
    assert new['cursor'] > before['cursor']
    assert new['history']['turns'] == [] and new['history']['queue'] == []
    assert new['history']['model_id'] is None and new['history']['approval_mode'] == 'manual'
    assert 'reset' in new['capabilities']
    events = await read_canvas_events(canvas_client, assistant_url, after=before['cursor'])
    assert [(event['type'], event['cursor'], event['turn_id']) for event in events] == [('conversation.reset', new['cursor'], None)]
    assert await read_canvas_events(canvas_client, assistant_url) == events
    assert (await canvas_client.get(session_url + '/snapshot')).json()['data'] == new
    assert (await canvas_client.get(path)).json()['data']['revision'] == canvas['revision']

    for headers in ({}, {'X-Conversation-Generation': '0'}):
        stale = await canvas_client.post(session_url + '/turns', headers=headers, json={'request_id': 'old-0', 'text': '旧对话 0'})
        assert stale.status_code == 409
    stale_reset = await canvas_client.post(session_url + '/reset', headers={'X-Conversation-Generation': '0'})
    assert stale_reset.status_code == 409
    retired_approval = await canvas_client.post(session_url + '/proposals/old-0',
        params={'project_id': 'p'} if scene_owned else {}, headers={'X-Conversation-Generation': '0'},
        json={'action': 'approve', 'expected_revision': canvas['revision']})
    assert retired_approval.status_code == 409, retired_approval.text

    next_turn = await canvas_client.post(session_url + '/turns', headers={'X-Conversation-Generation': '1'},
                                        json={'request_id': 'fresh', 'text': '重置后第一轮'})
    assert next_turn.status_code == 202, next_turn.text
    terminal = await wait_for_chat_event(canvas_client, session_url, 'fresh', 'turn.completed', after=new['cursor'])
    assert terminal['payload']['text'] == '新的答复'
    assert [item['content'] for item in prompts[-1] if item['role'] == 'user'] == ['重置后第一轮']
    assert [item['type'] for item in await read_canvas_events(canvas_client, assistant_url)] == [
        'conversation.reset', 'turn.accepted', 'turn.completed',
    ]

    headers = {'X-Conversation-Generation': '1'}
    for index in range(3):
        turn = await canvas_client.post(session_url + '/turns', headers=headers,
            json={'request_id': f'old-{index}', 'text': f'新对话 {index}'})
        assert turn.status_code == 202, turn.text
        await wait_for_chat_event(canvas_client, session_url, f'old-{index}', 'turn.completed', after=new['cursor'])
    assert '旧摘要' not in json.dumps(prompts[-1], ensure_ascii=False)
    compact = await canvas_client.post(session_url + '/compact', headers=headers)
    if lost:
        assert compact.status_code == 409 and 'CHAT_COMPACTION_BUSY' in compact.text, compact.text
        assert summary_calls == 2
        again = await canvas_client.post(session_url + '/reset', headers=headers)
        assert again.status_code == 409, again.text
        assert again.json()['detail']['code'] == 'CANVAS_ASSISTANT_RECEIPT_PENDING'
    else:
        assert compact.is_success and compact.json()['data'] is True, compact.text
        assert summary_calls == 3


@pytest.mark.asyncio
async def test_canvas_reset_waits_for_the_active_reply_and_discards_late_provider_result(canvas_client, monkeypatch):
    canvas = (await canvas_client.post('/canvases', json={'name': '正在回复的画布'})).json()['data']
    session = canvas_chat_url(f"/canvases/{canvas['id']}")
    entered, release = asyncio.Event(), asyncio.Event()
    real_send = httpx.AsyncClient.send

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await real_send(client, request, **kwargs)
        entered.set()
        await release.wait()
        return httpx.Response(200, request=request, json={
            'id': 'reply', 'object': 'chat.completion', 'created': 1, 'model': 'canvas-text',
            'choices': [{'index': 0, 'finish_reason': 'stop', 'message': {'role': 'assistant', 'content': '迟到的答复'}}],
        })

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    async with canvas_client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).api_key = 'local-test-key'
        db.add(ModelSettings(id=1, default_text_model_id='canvas-text'))
    admitted = await canvas_client.post(session + '/turns', json={'request_id': 'live', 'text': '正在执行的回复'})
    assert admitted.status_code == 202, admitted.text
    try:
        await asyncio.wait_for(entered.wait(), timeout=4)
        refused = await canvas_client.post(session + '/reset')
        assert refused.status_code == 409, refused.text
        assert refused.json()['detail']['code'] == 'CANVAS_ASSISTANT_REPLY_ACTIVE'
        stopped = await canvas_client.post(session + '/turns/live/stop/snapshot')
        assert stopped.is_success, stopped.text
        new = await canvas_client.post(session + '/reset')
        assert new.is_success, new.text
        retry = await canvas_client.post(session + '/turns', headers={'X-Conversation-Generation': '1'},
                                         json={'request_id': 'repeat', 'text': '正在执行的回复'})
        assert retry.status_code == 409, retry.text
    finally:
        release.set()
    snapshot = (await canvas_client.get(session + '/snapshot')).json()['data']
    assert snapshot == new.json()['data']
    assert snapshot['history']['turns'] == []


@pytest.mark.asyncio
async def test_canvas_reset_discards_paused_work_after_independent_generation_finishes(canvas_client, monkeypatch):
    canvas = (await canvas_client.post('/canvases', json={'name': '等待选择的画布'})).json()['data']
    canvas_id = canvas['id']
    url = f'/canvases/{canvas_id}'
    session = canvas_chat_url(url)
    calls = 0
    real_send = httpx.AsyncClient.send

    async def respond(client, request, **kwargs):
        nonlocal calls
        if request.url.host != 'example.test':
            return await real_send(client, request, **kwargs)
        calls += 1
        return httpx.Response(200, request=request, json={
            'id': 'choice', 'object': 'chat.completion', 'created': 1, 'model': 'canvas-text',
            'choices': [{'index': 0, 'finish_reason': 'tool_calls', 'message': {'role': 'assistant', 'tool_calls': [{
                'id': 'old-tool', 'type': 'function', 'function': {'name': 'ask_canvas_question', 'arguments': json.dumps({
                    'question': '采用哪种情绪？', 'options': ['紧张逼近', '保持疏离'],
                })},
            }]}}],
        })

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    async with canvas_client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).api_key = 'local-test-key'
        (await db.get(Model, 'canvas-text')).capability_profile = {'tool_calling': {'declaration': 'supported'}}
        db.add(ModelSettings(id=1, default_text_model_id='canvas-text'))
    paused = await observe_canvas_turn(canvas_client, url, json={'request_id': 'waiting', 'text': '设置场景情绪'})
    question = paused.detail['question']
    assert question['options'] == ['紧张逼近', '保持疏离']
    async with canvas_client.canvas_sessions.begin() as db:
        db.add_all([
            CanvasAssistantQueuedMessage(canvas_id=canvas_id, request_id='queued', position=1, state='queued',
                                         request_digest='queued', command={'text': '排队中的下一条'}),
            CanvasAssistantPreview(id='old-preview', canvas_id=canvas_id, source_id='waiting',
                                   model_id='canvas-text', basis='old', draft=False, snapshot={}),
            Task(initiator_user_id="admin", tenant_id="default", id='independent-generation', kind='canvas_media', target_type='canvas_processor', status='running',
                 input_snapshot={'canvas_id': canvas_id}),
        ])
    refused = await canvas_client.post(session + '/reset')
    assert refused.status_code == 409, refused.text
    assert refused.json()['detail']['code'] == 'CANVAS_TASK_BUSY'
    history = (await canvas_client.get(session + '/snapshot')).json()['data']['history']
    assert history['pending_question']['id'] == question['id'] and history['queue'][0]['request_id'] == 'queued'
    async with canvas_client.canvas_sessions.begin() as db:
        task = await db.get(Task, 'independent-generation')
        task.status = 'succeeded'
        task.result = {'media': '独立成果'}
    reset = await canvas_client.post(session + '/reset')
    assert reset.is_success, reset.text
    history = reset.json()['data']['history']
    assert history['pending_request'] is None and history['pending_question'] is None
    assert history['pending_progress'] is None and history['queue'] == []
    late_answer = await canvas_client.post(session + '/turns/waiting/answer',
        json={'question_id': question['id'], 'answer': '保持疏离'})
    assert late_answer.status_code == 409, late_answer.text
    assert calls == 1
    assert [event['type'] for event in await read_canvas_events(canvas_client, url)] == ['conversation.reset']
    async with canvas_client.canvas_sessions() as db:
        assert await db.get(CanvasAssistantPreview, 'old-preview') is None
        assert (await db.get(Task, 'independent-generation')).result == {'media': '独立成果'}


@pytest.mark.asyncio
async def test_reset_stays_after_a_legacy_turn_cursor(canvas_client):
    canvas = (await canvas_client.post('/canvases', json={'name': '迁移前助手历史'})).json()['data']
    canvas_id = canvas['id']
    url = f'/canvases/{canvas_id}'
    async with canvas_client.canvas_sessions.begin() as db:
        db.add(CanvasAssistantSession(canvas_id=canvas_id, sequence=5))
        await db.flush()
        db.add(CanvasAssistantTurn(canvas_id=canvas_id, request_id='legacy', sequence=5,
                                   text='旧请求', reply='旧答复', model_id='canvas-text'))
    [legacy] = await read_canvas_events(canvas_client, url)
    assert legacy['cursor'] == 5
    result = await canvas_client.post(canvas_chat_url(url) + '/reset')
    assert result.is_success
    [changed] = await read_canvas_events(canvas_client, url, after=legacy['cursor'])
    assert changed['type'] == 'conversation.reset' and changed['cursor'] == 6


@pytest.mark.asyncio
async def test_reset_waits_for_approved_edits_and_retires_undecided_groups(canvas_client):
    canvas = (await canvas_client.post('/canvases', json={'name': '等待已批准修改'})).json()['data']
    canvas_id = canvas['id']
    url = f'/canvases/{canvas_id}'
    access = ApprovalAccess(scope=ApprovalScope(kind='canvas', id=canvas_id), actor_id='operator',
                            permissions={'read', 'submit', 'decide'})
    async with canvas_client.canvas_sessions.begin() as db:
        plan = await canvas_edits(db, None).preview(canvas_id, [
            CanvasEditGroup(id='approved', cards=[TextContentCard(id='saved-shot', text='已写入画布')]),
            CanvasEditGroup(id='undecided', cards=[TextContentCard(id='unapproved-shot', text='未批准提案')]),
        ])
        request = await CanvasEditApprovals(db).submit(access, None, plan, object_id='proposal', version='v1',
                                                       idempotency_key='preview')
        decision = await ApprovalService(db).decide(access, request.id, version='v1', group_ids=('approved',),
                                                    action='approve', idempotency_key='approve')
    session = canvas_chat_url(url)
    refused = await canvas_client.post(session + '/reset')
    assert refused.status_code == 409, refused.text
    assert refused.json()['detail']['code'] == 'CANVAS_APPROVED_EDIT_PENDING'
    await advance_approved_canvas_edits(canvas_client.canvas_sessions, identities=get_identity_provider(), policy=get_permission_policy())
    result = await canvas_client.post(session + '/reset')
    assert result.is_success, result.text
    document = (await canvas_client.get(url)).json()['data']['document']
    assert [card['id'] for card in document['cards']] == ['saved-shot']
    async with canvas_client.canvas_sessions() as db:
        receipt, = await CanvasEditApprovals(db).read_receipts(access, decision.id)
        assert receipt.state == 'applied'
        old = await ApprovalService(db).read(access, request.id)
        assert not old.active and old.group_states == {'approved': 'approved', 'undecided': 'pending'}
