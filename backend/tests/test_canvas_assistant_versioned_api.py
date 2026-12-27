"""真实双画布入口使用新工具、版本化审批和执行回执。"""

import asyncio
import json

import httpx
import pytest

from app.models.llm import Model, Provider
from app.services.generation_canvas import assistant as canvas_assistant, assistant_versioned_approval
from tests.canvas_urls import seed_scene_canvas
from tests.chat_events import canvas_chat_url, observe_canvas_turn, read_canvas_chat_snapshot, read_canvas_events
from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # noqa: F401


@pytest.mark.asyncio
@pytest.mark.parametrize(('scene', 'native', 'delayed', 'batch'), [
    (False, True, False, False), (True, False, False, False),
    (False, True, True, False), (True, False, True, False),
    (False, False, False, True), (True, False, False, True),
    (False, False, False, "mixed"), (True, False, False, "mixed-failed-revision"),
    (False, False, False, "mixed-inflight"), (True, False, False, "mixed-inflight"),
    (False, False, False, "mixed-expired"), (True, False, False, "mixed-expired"),
])
async def test_assistant_partial_approval_uses_original_version_and_actual_receipt(
    canvas_client, monkeypatch, scene, native, delayed, batch,
):
    async with canvas_client.canvas_sessions.begin() as db:
        model = await db.get(Model, 'canvas-text')
        model.capability_profile = {'tool_calling': {'declaration': 'supported'}} if native else {'tool_calling': False}
        (await db.get(Provider, model.provider_id)).api_key = 'fixture'
    groups = [
        {'title': '第一镜', 'changes': [{'kind': 'add_card', 'reference': 'one',
            'card': {'kind': 'add_text_card', 'text': '第一镜晨光'}}]},
        {'title': '第二镜', 'changes': [{'kind': 'add_card', 'reference': 'two',
            'card': {'kind': 'add_text_card', 'text': '第二镜桥面'}}]},
    ]
    if batch in ('mixed', 'mixed-failed-revision', 'mixed-inflight', 'mixed-expired'):
        groups.extend([
            {'title': '第三镜', 'changes': [{'kind': 'add_card', 'reference': 'three',
                'card': {'kind': 'add_text_card', 'text': '第三镜远景'}}]},
            {'title': '第四镜', 'changes': [{'kind': 'add_card', 'reference': 'four',
                'card': {'kind': 'add_text_card', 'text': '第四镜等待'}}]},
        ])
    created = (await seed_scene_canvas(canvas_client, '/canvases/p', json={'name': '镜头'}) if scene
               else await canvas_client.post('/canvases', json={'name': '镜头'}))
    canvas = created.json()['data']
    path = f"/canvases/{canvas['id']}"
    params = {'project_id': 'p'} if scene else {}
    selected = await canvas_client.patch(path + '/assistant/model', params=params, json={'model_id': 'canvas-text'})
    assert selected.status_code == 200, selected.text
    original = httpx.AsyncClient.send
    revision_started, finish_revision = asyncio.Event(), asyncio.Event()
    revision_calls = 0

    async def respond(self, request, **kwargs):
        nonlocal revision_calls
        if request.url.host != 'example.test':
            return await original(self, request, **kwargs)
        command = json.loads(request.content)
        latest = next(item['content'] for item in reversed(command['messages']) if item['role'] == 'user')
        if '哪些卡已经写入？' in latest:
            history = next(item['content'] for item in command['messages'] if item['role'] == 'assistant')
            assert '"outcome": "applied"' in history
            assert first['edits'][0]['card_id'] in history
            assert second['edits'][0]['card_id'] not in history
            reply = {'role': 'assistant', 'content': '第一镜已经写入。'}
        elif '为已有卡' in latest:
            card_id = first['edits'][0]['card_id']
            change = {'title': '调整第一镜', 'changes': [{'kind': 'edit_field', 'change': {
                'card_id': card_id, 'target': {'kind': 'card_text'},
                'text': '第一镜近景' if '近景' in latest else '第一镜远景',
            }}]}
            if '远景' in latest:
                change['changes'].append({'kind': 'add_card', 'reference': 'companion',
                                          'card': {'kind': 'add_text_card', 'text': '同组参考'}})
            reply = {'role': 'assistant', 'content': json.dumps({'reply': '请核对构图。', 'groups': [change]},
                                                               ensure_ascii=False)}
        elif '改成侧面' in latest and batch == 'mixed-failed-revision':
            reply = {'role': 'assistant', 'content': '需要再核对侧面构图。'}
        elif '改成侧面' in latest:
            revision_calls += 1
            if batch in ('mixed-inflight', 'mixed-expired') and revision_calls == 1:
                revision_started.set()
                await finish_revision.wait()
            change = {'title': '侧面构图', 'changes': [{'kind': 'add_card', 'reference': 'three' if batch in ('mixed', 'mixed-failed-revision', 'mixed-inflight', 'mixed-expired') else 'two',
                'card': {'kind': 'add_text_card', 'text': '第三镜侧面' if batch in ('mixed', 'mixed-failed-revision', 'mixed-inflight', 'mixed-expired') else '第二镜侧面'}}]}
            if native:
                called = {item.get('tool_call_id') for item in command['messages'] if item['role'] == 'tool'}
                if 'revision-preview' in called:
                    reply = {'role': 'assistant', 'content': '请核对侧面构图。'}
                else:
                    identity = 'revision-preview' if 'revision-read' in called else 'revision-read'
                    tool, args = ('preview_canvas_changes', {'groups': [change]}) if identity == 'revision-preview' else ('read_canvas', {})
                    reply = {'role': 'assistant', 'tool_calls': [{'id': identity, 'type': 'function', 'function': {
                        'name': tool, 'arguments': json.dumps(args, ensure_ascii=False),
                    }}]}
            else:
                reply = {'role': 'assistant', 'content': json.dumps({'reply': '请核对侧面构图。', 'groups': [change]},
                                                                   ensure_ascii=False)}
        elif native:
            names = {entry['function']['name'] for entry in command.get('tools', ())}
            assert 'preview_canvas_changes' in names and 'read_canvas' in names
            assert 'propose_canvas_changes' not in names
            results = {item.get('tool_call_id') for item in command['messages'] if item['role'] == 'tool'}
            if 'preview' not in results:
                identity = 'preview' if 'read' in results else 'read'
                tool, args = ('preview_canvas_changes', {'groups': groups}) if identity == 'preview' else ('read_canvas', {})
                reply = {'role': 'assistant', 'tool_calls': [{'id': identity, 'type': 'function', 'function': {
                    'name': tool, 'arguments': json.dumps(args, ensure_ascii=False),
                }}]}
            else:
                reply = {'role': 'assistant', 'content': '请核对两个独立镜头。'}
        else:
            reply = {'role': 'assistant', 'content': json.dumps({'reply': '请核对两个独立镜头。', 'groups': groups}, ensure_ascii=False)}
        return httpx.Response(200, request=request, json={'id': 'controlled', 'object': 'chat.completion',
            'created': 1, 'model': 'canvas-text', 'choices': [{'index': 0, 'message': reply,
                'finish_reason': 'tool_calls' if 'tool_calls' in reply else 'stop'}]})

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    conversation = await observe_canvas_turn(canvas_client, path, json={
        'request_id': 'two-shots', 'text': '请新建两个镜头的内容卡',
        'context': {'scope': 'canvas', 'revision': canvas['revision'], 'draft': canvas['document']},
    })
    assert conversation.receipt.status_code == 202, conversation.receipt.text
    turn = conversation.detail
    first, second, *other = turn['proposal']['groups']
    assert first['state'] == second['state'] == 'pending'
    assert (await canvas_client.get(path, params=params)).json()['data']['revision'] == canvas['revision']
    choice = {'action': 'approve', 'expected_revision': canvas['revision'], 'group_ids': [first['id']], 'decision_id': 'click'}
    decision_path = canvas_chat_url(path) + '/proposals/two-shots'
    if batch in ('mixed', 'mixed-failed-revision', 'mixed-inflight', 'mixed-expired'):
        third, fourth = other
        choice = {**choice, 'group_ids': [first['id'], second['id'], third['id']],
            'confirmation_text': '第一镜：批准\n第二镜：拒绝\n第三镜：改成侧面',
            'confirmation_choices': [
                {'group_id': first['id'], 'action': 'approve'},
                {'group_id': second['id'], 'action': 'reject'},
                {'group_id': third['id'], 'action': 'revise', 'card_id': third['edits'][0]['card_id'],
                 'feedback': '改成侧面'},
            ]}
        if batch == 'mixed-inflight':
            original_submit = asyncio.create_task(canvas_client.post(decision_path, params=params, json=choice))
            try:
                await asyncio.wait_for(revision_started.wait(), timeout=5)
                replay = await canvas_client.post(decision_path, params=params, json=choice)
                assert replay.is_success, replay.text
                assert replay.json()['data']['confirmation_in_progress'] is True
                snapshot = (await read_canvas_chat_snapshot(canvas_client, path, params=params)).json()['data']['history']
                [message] = [item for item in snapshot['turns'] if item.get('confirmation_submission')]
                assert not message.get('confirmation_issues'), message
                proposal = next(item for item in snapshot['turns'] if item['request_id'] == 'two-shots')
                assert [item['state'] for item in proposal['proposal']['groups']] == ['applied', 'rejected', 'pending', 'pending']
            finally:
                finish_revision.set()
                response = await original_submit
            assert response.is_success, response.text
            assert revision_calls == 1
        if batch == 'mixed-expired':
            monkeypatch.setattr(canvas_assistant, 'TURN_LEASE_SECONDS', 1)
            interrupted = asyncio.create_task(canvas_client.post(decision_path, params=params, json=choice))
            await asyncio.wait_for(revision_started.wait(), timeout=5)
            interrupted.cancel()
            with pytest.raises(asyncio.CancelledError):
                await interrupted
            await asyncio.sleep(1.1)
        for _ in range(2):
            response = await canvas_client.post(decision_path, params=params, json=choice)
            assert response.is_success, response.text
        saved = (await canvas_client.get(path, params=params)).json()['data']
        assert [card['text'] for card in saved['document']['cards']] == ['第一镜晨光']
        assert not response.json()['data'].get('confirmation_in_progress')
        if batch == 'mixed-expired':
            # 首次修订已送达，租约到期并不能确认未执行。重放审批也不能授权第二次外发。
            assert revision_calls == 1
        history = (await read_canvas_chat_snapshot(canvas_client, path, params=params)).json()['data']['history']
        exchanges = history['turns']
        [message] = [item for item in exchanges if item.get('confirmation_submission')]
        assert message['text'] == choice['confirmation_text']
        source = next(item for item in exchanges if item['request_id'] == 'two-shots')
        incomplete = batch in ('mixed-failed-revision', 'mixed-expired')
        expected = 'pending' if incomplete else 'superseded'
        assert [item['state'] for item in source['proposal']['groups']] == ['applied', 'rejected', expected, 'pending']
        revisions = [item for item in exchanges if item.get('revises') == 'two-shots']
        if incomplete:
            assert [(issue['group_id'], issue['title']) for issue in message['confirmation_issues']] == [(third['id'], '第三镜')]
        if batch == 'mixed-expired':
            assert not revisions
            assert history['pending_request']['revises'] == 'two-shots'
            assert history['pending_progress']['error_code']
            assert not history['pending_progress']['streaming']
        elif batch == 'mixed-failed-revision':
            [revision] = revisions
            assert revision['proposal'] is None
        else:
            [revision] = revisions
            assert not message.get('confirmation_issues')
            assert revision['proposal']['groups'][0]['edits'][0]['target']['card']['text'] == '第三镜侧面'
            assert len(revision['proposal']['groups']) == 1
        later = await canvas_client.post(decision_path, params=params, json={
            'action': 'approve', 'decision_id': 'unrelated', 'expected_revision': saved['revision'],
            'group_ids': [fourth['id']],
        })
        assert later.is_success, later.text
        if batch == 'mixed-expired':
            assert revision_calls == 1
            updated = (await canvas_client.get(path, params=params)).json()['data']
            assert [card['text'] for card in updated['document']['cards']] == ['第一镜晨光', '第四镜等待']
        return
    if batch:
        choice = {**choice, 'group_ids': [first['id'], second['id']],
                  'confirmation_text': '第一镜：批准\n第二镜：批准'}
        response = await canvas_client.post(decision_path, params=params, json=choice)
        assert response.is_success, response.text
        applied = response.json()['data']
        assert applied['receipt']
        saved = (await canvas_client.get(path, params=params)).json()['data']
        assert [card['text'] for card in saved['document']['cards']] == ['第一镜晨光', '第二镜桥面']

        replay = await canvas_client.post(decision_path, params=params, json=choice)
        assert replay.is_success and replay.json()['data']['receipt'] == applied['receipt']
        changed = await canvas_client.post(decision_path, params=params, json={
            **choice, 'confirmation_text': '另一份决定',
        })
        assert changed.status_code == 409
        legacy = await canvas_client.post(decision_path, params=params, json={
            name: value for name, value in choice.items() if name != 'confirmation_text'
        })
        assert legacy.status_code == 409
        snapshot = (await read_canvas_chat_snapshot(canvas_client, path, params=params)).json()['data']['history']['turns']
        assert [(item['text'], item['reply']) for item in snapshot if item.get('confirmation_submission')] == [
            ('第一镜：批准\n第二镜：批准', ''),
        ]
        original_turn = next(item for item in snapshot if item['request_id'] == 'two-shots')
        assert [entry['group_ids'] for entry in original_turn['approval_audit'] if entry['outcome'] == 'applied'] == [
            [first['id']], [second['id']],
        ]
        return
    if delayed:
        async def delay_execution(*_args):
            return None

        with monkeypatch.context() as delayed_worker:
            delayed_worker.setattr(assistant_versioned_approval, 'execute_assistant_edit_request', delay_execution)
            signed = await canvas_client.post(decision_path, params=params, json=choice)
        assert signed.is_success and signed.json()['data']['receipt'] is None
        revision = await observe_canvas_turn(canvas_client, path, json={
            'request_id': 'revise-while-writing', 'text': '改成侧面',
            'revises': 'two-shots', 'revises_card_id': second['edits'][0]['card_id'],
            'context': {'scope': 'canvas', 'revision': canvas['revision'], 'draft': canvas['document']},
        })
        assert revision.receipt.is_success, revision.receipt.text
        [revised] = revision.detail['proposal']['groups']
        assert revised['id'] == second['id']
        assert revised['edits'][0]['target']['card']['text'] == '第二镜侧面'
        original_receipt = await canvas_client.post(decision_path, params=params, json=choice)
        assert original_receipt.is_success and original_receipt.json()['data']['receipt']
        saved = (await canvas_client.get(path, params=params)).json()['data']
        assert [card['text'] for card in saved['document']['cards']] == ['第一镜晨光']
        return
    response = await canvas_client.post(decision_path, params=params, json=choice)
    assert response.status_code == 200, response.text
    applied = response.json()['data']
    assert applied['receipt'] and not applied['graph_resumed']
    assert [group['state'] for group in applied['proposal']['groups']] == ['applied', 'pending']
    assert [card['text'] for card in applied['canvas']['document']['cards']] == ['第一镜晨光']
    assert (await canvas_client.post(decision_path, params=params, json=choice)).json()['data']['receipt'] == applied['receipt']
    events = await read_canvas_events(canvas_client, path)
    assert [event['type'] for event in events].count('approval.decided') == 1
    assert [event['type'] for event in events].count('execution.succeeded') == 1

    follow_up = await observe_canvas_turn(canvas_client, path, json={
        'request_id': 'check-written', 'text': '哪些卡已经写入？',
        'context': {'scope': 'canvas', 'revision': applied['canvas']['revision'], 'draft': applied['canvas']['document']},
    })
    assert follow_up.detail['reply'].startswith('第一镜已经写入。')

    revision = await observe_canvas_turn(canvas_client, path, json={
        'request_id': 'revise-second', 'text': '改成侧面',
        'revises': 'two-shots', 'revises_card_id': second['edits'][0]['card_id'],
        'context': {'scope': 'canvas', 'revision': applied['canvas']['revision'], 'draft': applied['canvas']['document']},
    })
    assert revision.receipt.is_success, revision.receipt.text
    [revised] = revision.detail['proposal']['groups']
    assert revised['id'] == second['id']
    assert revised['edits'][0]['card_id'] == second['edits'][0]['card_id']
    assert revised['edits'][0]['target']['card']['text'] == '第二镜侧面'
    stale = await canvas_client.post(decision_path, params=params, json={
        **choice, 'decision_id': 'stale-second', 'group_ids': [second['id']],
    })
    assert stale.status_code == 409, stale.text

    if not native:
        field = await observe_canvas_turn(canvas_client, path, json={
            'request_id': 'edit-existing', 'text': '请为已有卡修改第一镜为远景',
            'context': {'scope': 'canvas', 'revision': applied['canvas']['revision'], 'draft': applied['canvas']['document']},
        })
        assert field.receipt.is_success, field.receipt.text
        [field_group] = field.detail['proposal']['groups']
        existing_id = first['edits'][0]['card_id']
        companion_id = field_group['edits'][1]['card_id']
        field_choice = {**choice, 'expected_revision': applied['canvas']['revision'], 'group_ids': [field_group['id']]}
        reviewed = await canvas_client.post(canvas_chat_url(path) + '/proposals/edit-existing', params=params, json={
            **field_choice, 'decision_id': 'review-existing', 'review_card_id': existing_id,
        })
        assert reviewed.is_success and not reviewed.json()['data']['receipt']
        assert reviewed.json()['data']['proposal']['groups'][0]['reviewed_cards'] == [existing_id]
        revised_field = await observe_canvas_turn(canvas_client, path, json={
            'request_id': 'revise-existing', 'text': '为已有卡改成近景',
            'revises': 'edit-existing', 'revises_field': {'group_id': field_group['id'], 'change_index': 0},
            'context': {'scope': 'canvas', 'revision': applied['canvas']['revision'], 'draft': applied['canvas']['document']},
        })
        assert revised_field.receipt.is_success, revised_field.receipt.text
        [revised_group] = revised_field.detail['proposal']['groups']
        assert revised_group['id'] == field_group['id']
        assert revised_group['edits'][0]['card_id'] == existing_id
        assert revised_group['edits'][0]['after'] == '第一镜近景'
        assert existing_id not in revised_group.get('reviewed_cards', [])
        reviewed = await canvas_client.post(canvas_chat_url(path) + '/proposals/revise-existing', params=params, json={
            **field_choice, 'decision_id': 'review-companion', 'review_card_id': companion_id,
        })
        assert reviewed.is_success and not reviewed.json()['data']['receipt']
        assert (await canvas_client.get(path, params=params)).json()['data']['document']['cards'][0]['text'] == '第一镜晨光'
