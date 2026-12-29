"""Verify an approved layout stays pending until the current editor reports its outcome."""

import asyncio
import json
import threading

import httpx
import pytest
from sqlalchemy import event
from sqlalchemy.orm import Session

from app.models.canvas_assistant import CanvasAssistantTurn

from app.models.llm import Model
from tests.test_canvas_assistant_edit_api import assistant_edit_model  # pylint: disable=unused-import
from tests.canvas_urls import canvas_params, canvas_url, seed_scene_canvas
from tests.chat_events import canvas_chat_action_url, canvas_chat_url, observe_canvas_turn, read_canvas_chat_snapshot, wait_for_chat_event
from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # pylint: disable=unused-import


@pytest.mark.asyncio
@pytest.mark.usefixtures('assistant_edit_model')
@pytest.mark.parametrize('canvas_client', ['sqlite'], indirect=True)
async def test_large_layout_summary_can_resume_and_reread_original_proposal(canvas_client, monkeypatch):
    async with canvas_client.canvas_sessions.begin() as db:
        model = await db.get(Model, 'canvas-text')
        model.capability_profile = {**model.capability_profile, 'max_input_tokens': 64000}
    canvas = (await canvas_client.post('/canvases', json={'name': '批量布局'})).json()['data']
    url = f"/canvases/{canvas['id']}"
    session = canvas_chat_url(url)
    card_ids = [f"card-{index:02d}-" + 'x' * 56 for index in reversed(range(100))]
    before = {card_id: {'x': index * 20, 'y': 20} for index, card_id in enumerate(card_ids)}
    after = {card_id: {'x': point['x'] + 160, 'y': point['y']} for card_id, point in before.items()}
    draft = {**canvas['document'], 'cards': [{'id': card_id, 'type': 'content.text'} for card_id in card_ids]}
    saved = await canvas_client.put(url, json={'request_id': 'seed', 'expected_revision': 0, 'document': draft})
    assert saved.is_success, saved.text

    summaries, fragments = [], []
    original_send = httpx.AsyncClient.send

    def tool_call(call_id, name, arguments):
        return {'id': call_id, 'type': 'function', 'function': {'name': name, 'arguments': json.dumps(arguments)}}

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await original_send(client, request, **kwargs)
        body = json.loads(request.content)
        messages = body['messages']
        tool_messages = {message['tool_call_id']: message['content'] for message in messages if message['role'] == 'tool'}
        call = None
        if any(message['role'] == 'user' and message['content'] == '回读原布局' for message in messages):
            offset = 0
            if last := tool_messages.get(f'fragment-{len(fragments)}'):
                fragment = json.loads(last)
                fragments.append(fragment)
                offset = fragment.get('next_offset')
            if offset is not None:
                call = tool_call(f'fragment-{len(fragments)}', 'read_canvas', {
                    'read_reference': json.loads(summaries[0])['read_reference'], 'offset': offset,
                })
        elif 'scoped-read' not in tool_messages:
            call = tool_call('scoped-read', 'read_canvas', {'limit': 1})
        elif 'large-layout' not in tool_messages:
            call = tool_call('large-layout', 'preview_canvas_layout', {
                'card_ids': card_ids, 'group_name': '批量布局组', 'placement': {'kind': 'move', 'positions': after},
            })
        else:
            summaries.append(tool_messages['large-layout'])
            if 'creative-question' not in tool_messages:
                call = tool_call('creative-question', 'ask_canvas_question', {
                    'question': '保留这组布局吗？', 'options': ['保留', '再议'],
                })
        reply = {'role': 'assistant', **({'tool_calls': [call]} if call else {'content': '已核对布局'})}
        return httpx.Response(200, request=request, json={'id': 'layout-reply', 'object': 'chat.completion',
            'created': 1, 'model': body['model'], 'choices': [{'index': 0, 'message': reply,
            'finish_reason': 'tool_calls' if call else 'stop'}]})

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    paused = await observe_canvas_turn(canvas_client, url, json={
        'request_id': 'layout', 'text': '把这些卡分组并向右移动',
        'context': {'draft': draft, 'revision': saved.json()['data']['revision'], 'scope': 'canvas',
                    'layout_positions': before},
    })
    assert paused.event['type'] == 'question.asked', paused.detail
    summary = json.loads(summaries[0])
    assert summary['summarized'] is True and summary['card_count'] == 100
    assert len(summaries[0]) < 2000
    answered = await canvas_client.post(session + '/turns/layout/answer', json={
        'question_id': paused.detail['question']['id'], 'answer': '保留',
    })
    assert answered.status_code == 202, answered.text
    terminal = await wait_for_chat_event(canvas_client, session, 'layout', 'turn.completed', 'turn.interrupted')
    assert terminal['type'] == 'turn.completed', terminal
    assert summaries == [summaries[0], summaries[0]]
    original = terminal['detail']['layout']
    assert original['state'] == 'proposed' and original['before'] == before
    assert original['group']['card_ids'] == card_ids and original['placement']['positions'] == after

    rejected = await canvas_client.post(canvas_chat_action_url(url, '/layout/layout'), json={'action': 'reject'})
    assert rejected.json()['data']['state'] == 'rejected'
    reread = await observe_canvas_turn(canvas_client, url, json={'request_id': 'reread', 'text': '回读原布局'})
    assert reread.event['type'] == 'turn.completed', reread.detail
    assert len(fragments) > 1 and all(page['status'] == 'available' for page in fragments)
    offset = 0
    for index, page in enumerate(fragments):
        offset += len(page['content'])
        assert page['next_offset'] == (offset if index < len(fragments) - 1 else None)
    assert json.loads(''.join(page['content'] for page in fragments)) == original


@pytest.mark.asyncio
@pytest.mark.usefixtures('assistant_edit_model')
@pytest.mark.parametrize(('canvas_client', 'delete_project', 'stop_outcome', 'interrupt'), [
    ('sqlite', project, outcome, False) for project in (False, True) for outcome in (None, 'applied', 'stale')
] + [('sqlite', False, None, True), ('sqlite', False, 'before_claim', True), ('mysql', False, None, True),
     ('mysql', False, 'concurrent_review', False)],
    indirect=['canvas_client'])
async def test_layout_approval_survives_reload_and_records_one_editor_receipt(
        canvas_client, monkeypatch, delete_project, stop_outcome, interrupt, request):
    concurrent = stop_outcome == 'concurrent_review'
    entered, release = threading.Event(), threading.Event()
    if concurrent:
        stop_outcome = None
    if delete_project:
        canvas = (await seed_scene_canvas(canvas_client, '/canvases/p', json={'name': '布局'})).json()['data']
        target = canvas_url(f"/canvases/p/{canvas['id']}")
    else:
        canvas = (await canvas_client.post('/canvases', json={'name': '布局'})).json()['data']
        target = f"/canvases/{canvas['id']}"
    assistant = target + '/assistant'
    draft = {**canvas['document'], 'cards': [
        {'id': 'left', 'type': 'content.text'}, {'id': 'right', 'type': 'content.text'},
    ]}
    saved = await canvas_client.put(target, json={
        'request_id': 'seed', 'expected_revision': canvas['revision'], 'document': draft,
    })
    assert saved.status_code == 200, saved.text
    revision = saved.json()['data']['revision']

    async def delete_target(expected_revision):
        if delete_project:
            return await canvas_client.delete('/projects/p')
        return await canvas_client.delete(target, params={'expected_revision': expected_revision, **canvas_params(target)})

    async def assert_layout_blocks_deletion():
        result = await delete_target(revision)
        assert result.status_code == 409, result.text
        assert result.json()['detail']['code'] == 'CANVAS_APPROVED_EDIT_PENDING'

    original_send = httpx.AsyncClient.send

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await original_send(client, request, **kwargs)
        body = json.loads(request.content)
        if not body.get('tools'):
            reviews.append(json.loads(body['messages'][-1]['content']))
            if concurrent and len(reviews) == 1:
                entered.set()
                assert await asyncio.to_thread(release.wait, 15)
            return httpx.Response(200, request=request, json={
                'id': 'layout-review', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
                'choices': [{'index': 0, 'finish_reason': 'stop', 'message': {'role': 'assistant',
                    'content': '{"decision":"approve","reason":"移动与原话一致"}'}}],
            })
        results = [item['tool_call_id'] for item in body['messages'] if item['role'] == 'tool']
        actions = [('read_canvas', {}), ('preview_canvas_layout', {
            'card_ids': ['left', 'right'], 'group_name': '片头',
            'placement': {'kind': 'move', 'positions': {'left': {'x': 310, 'y': 100}, 'right': {'x': 520, 'y': 100}}},
        })]
        message = {'role': 'assistant', 'content': '已准备片头布局建议'}
        if len(results) < len(actions):
            name, args = actions[len(results)]
            message = {'role': 'assistant', 'tool_calls': [{
                'id': str(len(results)), 'type': 'function',
                'function': {'name': name, 'arguments': json.dumps(args)},
            }]}
        return httpx.Response(200, request=request, json={
            'id': 'answer', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
            'choices': [{'index': 0, 'finish_reason': 'tool_calls' if len(results) < len(actions) else 'stop',
                         'message': message}],
        })

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    source = {'request_id': 'layout', 'text': '把这两张卡分组并向右移动',
              'context': {'draft': draft, 'revision': revision, 'scope': 'selection', 'card_ids': ['left', 'right'],
                          'layout_positions': {'left': {'x': 100, 'y': 100}, 'right': {'x': 310, 'y': 100}}}}
    reviews = []
    automatic = interrupt or (not delete_project and stop_outcome is None)
    if automatic:
        assert (await canvas_client.patch(assistant + '/approval', json={'approval_mode': 'automatic'})).is_success
        source['text'] = '把这两张卡分组为片头并向右移动210'
    response = await observe_canvas_turn(canvas_client, assistant, json=source)
    assert response.receipt.status_code == 202, response.receipt.text
    proposal = response.detail['layout']
    assert proposal['state'] == 'proposed'
    session = canvas_chat_url(assistant)
    decision = canvas_chat_action_url(assistant, '/layout/layout')
    assert (await canvas_client.post(decision, json={'action': 'applied'})).status_code == 409
    assert response.detail['automatic_approval'] == automatic
    if automatic and interrupt:
        # Simulate an interrupted projection after the independent signing transaction.
        def interrupt_projection(db, *_):
            if any(isinstance(row, CanvasAssistantTurn) and row.layout and row.layout['state'] == 'waiting' for row in db.dirty):
                raise RuntimeError('projection interrupted')

        event.listen(Session, 'before_flush', interrupt_projection)
        try:
            with pytest.raises(RuntimeError, match='projection interrupted'):
                await canvas_client.post(decision, json={'action': 'automatic'})
        finally:
            event.remove(Session, 'before_flush', interrupt_projection)
    else:
        if concurrent:
            first = asyncio.create_task(canvas_client.post(decision, json={'action': 'automatic'}))
            try:
                assert await asyncio.to_thread(entered.wait, 10)
                with monkeypatch.context() as patch:
                    def unavailable(**_):
                        raise ValueError('client unavailable before dispatch')

                    patch.setattr('app.services.generation_canvas.assistant_auto_review.build_provider_agent_model',
                                  unavailable)
                    early = await canvas_client.post(decision, json={'action': 'automatic'})
                    assert early.status_code == 409, early.text
                duplicate = await canvas_client.post(decision, json={'action': 'automatic'})
            finally:
                release.set()
                approved = await first
            assert duplicate.status_code == 409, duplicate.text
        else:
            approved = await canvas_client.post(decision, json={'action': 'automatic' if automatic else 'approve'})
        assert approved.status_code == 200, approved.text
        assert approved.json()['data']['state'] == 'waiting'
    if automatic:
        review, = reviews
        assert review['user_request'] == source['text']
        assert review['evidence']['diff']['before']['left']['x'] == 100
        assert review['evidence']['diff']['placement']['positions']['left']['x'] == 310
    await assert_layout_blocks_deletion()
    history = await read_canvas_chat_snapshot(canvas_client, assistant)
    assert history.json()['data']['history']['turns'][0]['layout']['state'] == 'waiting'
    assert (await canvas_client.get(target)).json()['data']['document']['groups'] == []
    assert (await canvas_client.post(decision, json={'action': 'applied'})).status_code == 409
    second = await observe_canvas_turn(canvas_client, assistant, json={**source, 'request_id': 'stopped-layout'})
    assert second.receipt.status_code == 202, second.receipt.text
    stopped_layout = canvas_chat_action_url(assistant, '/layout/stopped-layout')
    assert (await canvas_client.post(stopped_layout, json={'action': 'approve'})).status_code == 200
    stopped = await canvas_client.post(canvas_chat_action_url(assistant, '/turns/stopped-layout/stop/snapshot'))
    assert stopped.status_code == 200, stopped.text
    assert (await canvas_client.post(stopped_layout, json={'action': 'claim'})).status_code == 409
    if stop_outcome == 'before_claim':
        stopped = await canvas_client.post(canvas_chat_action_url(assistant, '/turns/layout/stop/snapshot'))
        assert stopped.is_success, stopped.text
        assert (await canvas_client.post(decision, json={'action': 'claim'})).status_code == 409
        assert len(reviews) == 1
        assert (await delete_target(revision)).is_success
        return
    if request.node.callspec.params['canvas_client'] == 'mysql':
        replies = await asyncio.gather(*(canvas_client.post(decision, json={'action': 'claim'}) for _ in range(2)))
        assert all(reply.is_success for reply in replies)
        assert sorted(reply.json()['meta']['claimed'] for reply in replies) == [False, True]
        claimed = next(reply for reply in replies if reply.json()['meta']['claimed'])
    else:
        claimed = await canvas_client.post(decision, json={'action': 'claim'})
    assert claimed.json()['data']['state'] == 'executing'
    assert claimed.json()['meta'] == {'claimed': True}
    replay = {**claimed.json(), 'meta': {'claimed': False}}
    await assert_layout_blocks_deletion()
    assert (await canvas_client.post(decision, json={'action': 'claim'})).json() == replay
    action = stop_outcome or 'applied'
    if stop_outcome:
        stopped = await canvas_client.post(canvas_chat_action_url(assistant, '/turns/layout/stop/snapshot'))
        assert stopped.is_success, stopped.text
        [turn, _] = stopped.json()['data']['turns']
        assert turn['stopped'] and turn['layout']['state'] == 'executing'
        await assert_layout_blocks_deletion()
        assert (await canvas_client.post(decision, json={'action': 'approve'})).status_code == 409
        assert (await canvas_client.post(decision, json={'action': 'claim'})).json() == replay
        wrong_conversation = await canvas_client.post(decision, json={'action': action}, headers={'X-Conversation-Generation': '1'})
        assert wrong_conversation.status_code == 409 and wrong_conversation.json()['detail'] == 'CHAT_CONVERSATION_CHANGED'
    end_revision = revision
    if action == 'applied':
        assert (await canvas_client.post(decision, json={'action': 'applied'})).status_code == 409
        draft['groups'] = [{key: proposal['group'][key] for key in ('id', 'name', 'card_ids')}]
        save_group = await canvas_client.put(target, json={
            'request_id': 'editor', 'expected_revision': revision, 'document': draft,
        })
        assert save_group.status_code == 200, save_group.text
        end_revision = save_group.json()['data']['revision']
    acknowledged = await canvas_client.post(decision, json={'action': action})
    assert acknowledged.is_success, acknowledged.text
    assert acknowledged.json()['data']['state'] == action
    if automatic:
        latest = (await read_canvas_chat_snapshot(canvas_client, assistant)).json()['data']['history']['turns'][0]
        assert len(reviews) == 1
        entry, = latest['approval_audit']
        assert entry['decision_id'] == history.json()['data']['history']['turns'][0]['approval_audit'][0]['decision_id']
        assert (entry['executor'], entry['outcome']) == ('canvas-editor', 'applied')
    assert (await canvas_client.post(decision, json={'action': action})).json() == acknowledged.json()
    other = 'stale' if action == 'applied' else 'applied'
    assert (await canvas_client.post(decision, json={'action': other})).status_code == 409
    if stop_outcome:
        assert (await delete_target(end_revision)).is_success
        return
    assert (await canvas_client.post(session + '/reset')).is_success
    retired = await canvas_client.post(decision, json={'action': 'applied'})
    assert retired.status_code == 409 and retired.json()['detail'] == 'CHAT_CONVERSATION_CHANGED'
    assert (await delete_target(end_revision)).is_success
