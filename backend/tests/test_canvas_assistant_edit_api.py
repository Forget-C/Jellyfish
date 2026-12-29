"""Verify a typed assistant edit through conversation, approval and canvas reads."""

import asyncio
from contextlib import asynccontextmanager
import json
import os
from pathlib import Path
import socket
import sys

import httpx
import pytest
import pytest_asyncio
from fastapi import HTTPException

from app.models.llm import Model, ModelSettings, Provider
from app.services.generation_canvas import assistant_conflict_confirmation, assistant_versioned_approval
from tests.canvas_urls import append_canvas_path, canvas_url, seed_scene_canvas
from tests.chat_events import canvas_chat_action_url, canvas_chat_url, observe_canvas_turn, read_canvas_chat_snapshot
from tests.isolated_mysql import isolated_storage_environment
from tests.services.test_task_mysql import isolated_database_url
from tests.worker_process import start_test_worker, validate_worker_environment
from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # pylint: disable=unused-import


def _batch_field(arguments):
    return {'groups': [{'title': '字段', 'changes': [{'kind': 'edit_field', 'change': arguments}]}]}


def _batch_fields(arguments):
    return {'groups': [{'title': group['title'], **({'suggestion': group['suggestion']} if 'suggestion' in group else {}),
        'changes': [
        {'kind': 'edit_field', 'change': edit} for edit in group['edits']
    ]} for group in arguments['groups']]}


@pytest.mark.asyncio
@pytest.mark.usefixtures('assistant_edit_model')
@pytest.mark.parametrize('scene', [False, True])
@pytest.mark.parametrize('reject_conflict', [False, True])
async def test_submit_mixed_conflict_confirmation_batch(canvas_client, monkeypatch, scene, reject_conflict):
    canvas = (await seed_scene_canvas(canvas_client, '/canvases/p', json={'name': '分镜画布'}) if scene
              else await canvas_client.post('/canvases', json={'name': '自由画布'})).json()['data']
    path = canvas_url(f"/canvases/p/{canvas['id']}") if scene else f"/canvases/{canvas['id']}"
    params = {'project_id': 'p'} if scene else {}
    cards = [{'id': f'conflict-{number}', 'type': 'content.text', 'text': f'原始值 {number}'} for number in range(1, 4)]
    draft = {**canvas['document'], 'cards': [*canvas['document'].get('cards', []), *cards]}
    seeded = await canvas_client.put(path, params=params, json={
        'request_id': 'conflict-batch-seed', 'expected_revision': canvas['revision'], 'document': draft,
    })
    assert seeded.is_success, seeded.text
    revision = seeded.json()['data']['revision']
    original = httpx.AsyncClient.send
    question = '明确一下冲突值，再写入画布'
    feedback_replies = {
        '想知道为什么要改第一张': ('answer', '{"intent":"answer","reply":"当前文案已变更，需核对新旧构图。"}'),
        '改成侧面构图': ('revise', '```json\n{"intent":"revise","reply":""}\n```'),
        '或许可以调整？': ('clarify', '{"intent":"clarify","reply":"你希望了解依据，还是调整构图？"}'),
        '应用任何改动': ('clarify', '{"intent":"revise","reply":"","group_id":"2"}'),
        '模型输出前缀时的意见': ('clarify', '请先确认您想改什么。\n{"intent":"revise","reply":""}'),
        '模型重复判断时的意见': ('clarify', '{"intent":"clarify","intent":"revise","reply":""}'),
    }

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await original(client, request, **kwargs)
        body = json.loads(request.content)
        latest = next(item['content'] for item in reversed(body['messages']) if item['role'] == 'user')
        if latest in feedback_replies:
            assert not body.get('tools')
            content = feedback_replies[latest][1]
            return httpx.Response(200, request=request, json={
                'id': 'classified', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
                'choices': [{'index': 0, 'message': {'role': 'assistant', 'content': content}, 'finish_reason': 'stop'}],
            })
        if latest == question:
            evidence = json.dumps(body['messages'], ensure_ascii=False)
            assert '建议值 1' in evidence and '建议值 2' not in evidence
            assert not body.get('tools')
            return httpx.Response(200, request=request, json={
                'id': 'read-only', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
                'choices': [{'index': 0, 'message': {'role': 'assistant', 'content': '当前冲突只涉及第一张构图卡。'},
                             'finish_reason': 'stop'}],
            })
        called = {item.get('tool_call_id') for item in body['messages'] if item['role'] == 'tool'}
        prefix = 'revision' if latest == '将第三张改成侧面' else 'initial'
        groups = [{'title': f'构图 {number}', 'suggestion': f'用近景突出构图 {number} 的主体。', 'edits': [{'card_id': f'conflict-{number}',
            'target': {'kind': 'card_text'}, 'text': '侧面构图' if prefix == 'revision' else f'建议值 {number}'}]}
            for number in ([3] if prefix == 'revision' else range(1, 4))]
        message = {'role': 'assistant', 'content': '请核对新差异'}
        if prefix + '-preview' not in called:
            identity = prefix + '-preview' if prefix + '-read' in called else prefix + '-read'
            tool, args = ('preview_canvas_changes', _batch_fields({'groups': groups})) if identity.endswith('preview') else ('read_canvas', {})
            message = {'role': 'assistant', 'tool_calls': [{'id': identity, 'type': 'function', 'function': {
                'name': tool, 'arguments': json.dumps(args, ensure_ascii=False),
            }}]}
        return httpx.Response(200, request=request, json={
            'id': 'controlled', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
            'choices': [{'index': 0, 'message': message, 'finish_reason': 'tool_calls' if 'tool_calls' in message else 'stop'}],
        })

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    source = await observe_canvas_turn(canvas_client, path, json={
        'request_id': 'original-conflicts', 'text': '修改三张构图卡',
        'context': {'scope': 'canvas', 'revision': revision, 'draft': draft},
    })
    assert source.receipt.is_success, source.receipt.text
    group_ids = [group['id'] for group in source.detail['proposal']['groups']]
    assert len(group_ids) == 3
    assert source.detail['proposal']['groups'][0]['suggestion'] == '用近景突出构图 1 的主体。'
    for number, card in enumerate(cards, 1):
        card['text'] = f'手动值 {number}'
    changed = await canvas_client.put(path, params=params, json={
        'request_id': 'conflict-batch-manual', 'expected_revision': revision, 'document': draft,
    })
    assert changed.is_success, changed.text
    current_revision = changed.json()['data']['revision']
    decision_path = canvas_chat_action_url(path, '/proposals/original-conflicts')
    signed = await canvas_client.post(decision_path, params=params, json={
        'action': 'approve', 'decision_id': 'original-approved', 'expected_revision': revision, 'group_ids': group_ids,
    })
    assert signed.is_success, signed.text
    assert len(signed.json()['data']['conflicts']) == 3
    original_turn = (await read_canvas_chat_snapshot(canvas_client, path, params=params)).json()['data']['history']['turns'][0]
    conflict_decisions = {item['group_ids'][0]: item['decision_id']
                          for item in original_turn['approval_audit'] if item['outcome'] == 'conflict'}
    explanation = await observe_canvas_turn(canvas_client, path, json={
        'request_id': 'explain-first-conflict', 'text': question,
        'confirmation_question': {'card_id': 'conflict-1', 'groups': [{
            'source_id': 'original-conflicts', 'group_id': group_ids[0], 'decision_id': conflict_decisions[group_ids[0]],
        }]},
    })
    assert explanation.receipt.is_success, explanation.receipt.text
    assert explanation.detail['reply'] == '当前冲突只涉及第一张构图卡。'
    assert not any(explanation.detail.get(key) for key in ('proposal', 'preview', 'approval_audit', 'generation', 'layout'))
    if not reject_conflict:
        for index, (text, (intent, _)) in enumerate(feedback_replies.items()):
            classified = await observe_canvas_turn(canvas_client, path, json={
                'request_id': f'classify-confirmation-{index}', 'text': text,
                'confirmation_feedback': {'card_id': 'conflict-1', 'groups': [{
                    'source_id': 'original-conflicts', 'group_id': group_ids[0], 'decision_id': conflict_decisions[group_ids[0]],
                }]},
            })
            assert classified.receipt.is_success, classified.receipt.text
            assert classified.detail['confirmation_feedback_intent'] == intent
            assert bool(classified.detail['reply']) == (intent != 'revise')
            assert not any(classified.detail.get(key) for key in
                           ('proposal', 'preview', 'approval_audit', 'generation', 'layout', 'confirmation_submission'))
    after_question = (await read_canvas_chat_snapshot(canvas_client, path, params=params)).json()['data']['history']['turns']
    assert after_question[0]['approval_audit'] == original_turn['approval_audit']
    assert (await canvas_client.get(path, params=params)).json()['data']['revision'] == current_revision
    first_action = 'abandon' if reject_conflict else 'keep_current'
    batch = {'action': 'resolve_conflicts', 'decision_id': 'resolve-three', 'expected_revision': current_revision,
             'confirmation_text': '构图 1：保留当前值\n构图 2：重新预演\n构图 3：修订', 'conflict_choices': [
                 {'source_id': 'original-conflicts', 'group_id': group_id, 'decision_id': conflict_decisions[group_id],
                  'action': action, **({'pending_version_ids': []} if action == 'abandon' else {}),
                  **({'card_id': 'conflict-3', 'feedback': '将第三张改成侧面'} if action == 'revise' else {})}
                 for group_id, action in zip(group_ids, (first_action, 'repreview', 'revise'), strict=True)]}
    for _ in range(2):
        processed = await canvas_client.post(decision_path, params=params, json=batch)
        assert processed.is_success, processed.text
    assert (await canvas_client.post(decision_path, params=params, json={
        **batch, 'confirmation_text': '另一份决定',
    })).status_code == 409
    unchanged = (await canvas_client.get(path, params=params)).json()['data']
    assert unchanged['revision'] == current_revision
    assert [card['text'] for card in unchanged['document']['cards'] if card['id'].startswith('conflict-')] == [
        '手动值 1', '手动值 2', '手动值 3',
    ]
    turns = (await read_canvas_chat_snapshot(canvas_client, path, params=params)).json()['data']['history']['turns']
    [submission] = [turn for turn in turns if turn.get('confirmation_submission')]
    assert submission['text'] == batch['confirmation_text']
    assert not submission.get('confirmation_issues')
    resolution = 'abandoned' if reject_conflict else 'kept_current'
    assert [entry['group_ids'] for entry in turns[0]['approval_audit'] if entry.get(resolution)] == [[group_ids[0]]]
    retries = {turn['conflict_retry']['group_id']: turn for turn in turns if turn.get('conflict_retry')}
    assert list(retries) == group_ids[1:]
    assert retries[group_ids[1]]['proposal']['groups'][0]['edits'][0]['before'] == '手动值 2'
    assert retries[group_ids[2]]['proposal']['groups'][0]['edits'][0]['after'] == '侧面构图'
    stale = await observe_canvas_turn(canvas_client, path, json={
        'request_id': 'explain-replaced-conflict', 'text': question,
        'confirmation_question': {'card_id': 'conflict-2', 'groups': [{
            'source_id': 'original-conflicts', 'group_id': group_ids[1], 'decision_id': conflict_decisions[group_ids[1]],
        }]},
    })
    assert stale.receipt.status_code == 409, stale.receipt.text
    for group_id in group_ids[1:]:
        child = retries[group_id]
        approved = await canvas_client.post(canvas_chat_action_url(path, '/proposals/' + child['request_id']), params=params, json={
            'action': 'approve', 'decision_id': f'approve-{group_id}', 'expected_revision': current_revision,
            'group_ids': [child['proposal']['groups'][0]['id']],
        })
        assert approved.is_success, approved.text
    final = (await canvas_client.get(path, params=params)).json()['data']
    assert [card['text'] for card in final['document']['cards'] if card['id'].startswith('conflict-')] == [
        '手动值 1', '建议值 2', '侧面构图',
    ]


@pytest.mark.asyncio
@pytest.mark.usefixtures('assistant_edit_model')
@pytest.mark.parametrize('scene', [False, True])
async def test_revise_displayed_connection_conflict(canvas_client, monkeypatch, scene):
    created = await (seed_scene_canvas(canvas_client, '/canvases/p', json={'name': '分镜画布'}) if scene
                     else canvas_client.post('/canvases', json={'name': '自由画布'}))
    canvas = created.json()['data']
    path = canvas_url(f"/canvases/p/{canvas['id']}") if scene else f"/canvases/{canvas['id']}"
    params = {'project_id': 'p'} if scene else {}
    draft = {**canvas['document'], 'cards': [*canvas['document']['cards'],
        {'id': 'original-reference', 'type': 'content.text', 'text': '原参考'},
        {'id': 'manual-reference', 'type': 'content.text', 'text': '手动参考'},
        {'id': 'revised-reference', 'type': 'content.text', 'text': '修订参考'},
        {'id': 'model-target', 'type': 'model.text'},
    ]}

    async def save(request_id, revision):
        response = await canvas_client.put(path, params=params, json={
            'request_id': request_id, 'expected_revision': revision, 'document': draft,
        })
        assert response.is_success, response.text
        return response.json()['data']['revision']

    def connection(source_card):
        return {'source_card': source_card, 'source_port': 'text', 'target_card': 'model-target', 'target_port': 'text'}

    original_send = httpx.AsyncClient.send
    note = '把连线改用修订参考'

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await original_send(client, request, **kwargs)
        body = json.loads(request.content)
        latest = next(item['content'] for item in reversed(body['messages']) if item['role'] == 'user')
        called = {item.get('tool_call_id') for item in body['messages'] if item['role'] == 'tool'}
        message = {'role': 'assistant', 'content': '请核对新差异'}
        if 'link-preview' not in called:
            changes = [{'kind': 'connect_cards', **connection('revised-reference' if latest == note else 'original-reference')}]
            if latest != note:
                changes.extend(_batch_field({'card_id': 'original-reference',
                    'target': {'kind': 'card_text'}, 'text': '更新参考'})['groups'][0]['changes'])
            read = 'link-read' in called
            message = {'role': 'assistant', 'tool_calls': [{'id': 'link-preview' if read else 'link-read', 'type': 'function',
                'function': {'name': 'preview_canvas_changes' if read else 'read_canvas',
                    'arguments': json.dumps({'groups': [{'title': '参考及绑定', 'changes': changes}]} if read else {})}}]}
        return httpx.Response(200, request=request, json={
            'id': 'controlled', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
            'choices': [{'index': 0, 'message': message, 'finish_reason': 'stop' if 'content' in message else 'tool_calls'}],
        })

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    revision = await save('seed-link-conflict', canvas['revision'])
    source = await observe_canvas_turn(canvas_client, path, json={
        'request_id': 'link-proposal', 'text': '更新参考并连接到模型',
        'context': {'scope': 'canvas', 'revision': revision, 'draft': draft},
    })
    assert source.receipt.is_success, source.receipt.text
    [group] = source.detail['proposal']['groups']
    assert group['review_cards'] == ['original-reference']
    draft['edges'] = [{'id': 'manual-link', **connection('manual-reference')}]
    draft['input_order'] = {'model-target': {'text': ['manual-link']}}
    current_revision = await save('edit-link-before-approval', revision)
    proposal_path = canvas_chat_action_url(path, '/proposals/link-proposal')
    original = await canvas_client.post(proposal_path, params=params, json={
        'action': 'approve', 'decision_id': 'link-approval', 'expected_revision': revision, 'group_ids': [group['id']],
    })
    assert original.is_success, original.text
    assert {field['card_id'] for field in original.json()['data']['conflicts']} == {'model-target'}

    async def history():
        return (await read_canvas_chat_snapshot(canvas_client, path, params=params)).json()['data']['history']['turns']

    [turn] = await history()
    [conflict] = [entry for entry in turn['approval_audit'] if entry['outcome'] == 'conflict']
    choice = {'source_id': 'link-proposal', 'group_id': group['id'], 'decision_id': conflict['decision_id'],
              'action': 'revise', 'card_id': 'model-target', 'feedback': note}
    batch = {'action': 'resolve_conflicts', 'decision_id': 'revise-link', 'expected_revision': current_revision,
             'confirmation_text': note, 'conflict_choices': [choice]}
    unrelated = await canvas_client.post(proposal_path, params=params, json={
        **batch, 'conflict_choices': [{**choice, 'card_id': 'manual-reference'}],
    })
    assert unrelated.status_code == 422, unrelated.text
    wrong_decision = await canvas_client.post(proposal_path, params=params, json={
        **batch, 'conflict_choices': [{**choice, 'card_id': 'original-reference', 'decision_id': 'another-decision'}],
    })
    assert wrong_decision.status_code == 422, wrong_decision.text
    assert len(await history()) == 1

    for _ in range(2):
        result = await canvas_client.post(proposal_path, params=params, json=batch)
        assert result.is_success, result.text
    _, submission, preview = await history()
    assert submission['confirmation_submission'] and submission['text'] == note
    assert [outcome['status'] for outcome in submission['confirmation_outcomes']] == ['pending_confirmation']
    assert preview['conflict_retry']['card_id'] == 'model-target'
    [revised_group] = preview['proposal']['groups']
    [link, text] = revised_group['edits']
    assert link['target']['source_card'] == 'revised-reference'
    assert text['card_id'] == 'original-reference' and text['after'] == '更新参考'
    assert (await canvas_client.get(path, params=params)).json()['data']['revision'] == current_revision


@pytest.mark.asyncio
@pytest.mark.usefixtures('assistant_edit_model')
@pytest.mark.parametrize('scene', [False, True])
@pytest.mark.parametrize(('reuse_versions', 'abandon', 'converge'), [
    (False, False, False), (True, False, False), pytest.param(True, True, False, id='abandon'),
    pytest.param(False, False, True, id='converged-preview'),
])
async def test_repreview_remaining_conflicts_and_approve_only_the_reviewed_versions(
    canvas_client, monkeypatch, scene, reuse_versions, abandon, converge,
):
    canvas = (await seed_scene_canvas(canvas_client, '/canvases/p', json={'name': '分镜画布'}) if scene
              else await canvas_client.post('/canvases', json={'name': '自由画布'})).json()['data']
    path = canvas_url(f"/canvases/p/{canvas['id']}") if scene else f"/canvases/{canvas['id']}"
    params = {'project_id': 'p'} if scene else {}
    cards = [{'id': f'preview-{number}', 'type': 'content.text', 'text': f'原值 {number}'} for number in range(1, 6)]
    base = canvas['document'].get('cards', [])
    if reuse_versions:
        base = [*base, {'id': 'preview-target', 'type': 'model.text'}]
    draft = {**canvas['document'], 'cards': [*base, *cards]}
    original_send = httpx.AsyncClient.send
    arguments = _batch_fields({'groups': [{'title': f'改动 {number}', 'edits': [{'card_id': f'preview-{number}',
        'target': {'kind': 'card_text'}, 'text': f'新值 {number}'}]} for number in range(1, 5)]})
    arguments['groups'].append({'title': '删除第五张', 'changes': [
        {'kind': 'remove', 'card_id': 'preview-5', 'target': {'kind': 'delete_card'}},
    ]})
    connection = {'source_card': 'preview-1', 'source_port': 'text',
                  'target_card': 'preview-target', 'target_port': 'text'}
    if reuse_versions:
        arguments['groups'][0]['changes'].append({'kind': 'connect_cards', **connection})
    revision_arguments = _batch_field({'card_id': 'preview-2', 'target': {'kind': 'card_text'}, 'text': '修订建议 2'})

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await original_send(client, request, **kwargs)
        body = json.loads(request.content)
        latest = next(item['content'] for item in reversed(body['messages']) if item['role'] == 'user')
        if latest == '删除前后有哪些变化':
            evidence = next(item['content'] for item in body['messages'] if item['role'] == 'system')
            assert not body.get('tools')
            assert 'recorded_differences' in evidence and '手动改动' in evidence
            assert '"path": ["cards", "preview-5"]' in evidence
            return httpx.Response(200, request=request, json={
                'id': 'explain-delete', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
                'choices': [{'index': 0, 'message': {'role': 'assistant', 'content': '第五张卡片在预演后已被手动编辑。'},
                             'finish_reason': 'stop'}],
            })
        revision = latest == '调整第二张建议'
        prefix = 'revision-' if revision else ''
        called = {item.get('tool_call_id') for item in body['messages'] if item['role'] == 'tool'}
        finished = prefix + 'preview' in called
        message = {'role': 'assistant', 'content': '请核对新差异'}
        if not finished:
            has_read = prefix + 'read' in called
            tool = 'preview_canvas_changes' if has_read else 'read_canvas'
            tool_arguments = revision_arguments if revision else arguments
            message = {'role': 'assistant', 'tool_calls': [{'id': prefix + ('preview' if has_read else 'read'),
                         'type': 'function', 'function': {
                'name': tool, 'arguments': json.dumps(tool_arguments if has_read else {}, ensure_ascii=False),
            }}]}
        return httpx.Response(200, request=request, json={
            'id': 'controlled', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
            'choices': [{'index': 0, 'message': message, 'finish_reason': 'stop' if finished else 'tool_calls'}],
        })

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)

    async def save(request_id, revision, document):
        response = await canvas_client.put(path, params=params, json={
            'request_id': request_id, 'expected_revision': revision, 'document': document,
        })
        assert response.is_success, response.text
        return response.json()['data']['revision']

    async def turns():
        snapshot = await read_canvas_chat_snapshot(canvas_client, path, params=params)
        return snapshot.json()['data']['history']['turns']

    revision = await save('seed-preview-all', canvas['revision'], draft)
    original = await observe_canvas_turn(canvas_client, path, json={
        'request_id': 'proposal-to-repreview', 'text': '修改前四张并删除第五张',
        'context': {'scope': 'canvas', 'revision': revision, 'draft': draft},
    })
    assert original.receipt.is_success, original.receipt.text
    group_ids = [group['id'] for group in original.detail['proposal']['groups']]
    assert len(group_ids) == 5
    for card in cards:
        card['text'] = '手动改动'
    changed = await save('manually-change-all', revision, draft)
    proposal_path = canvas_chat_url(path) + '/proposals/'
    source_path = proposal_path + 'proposal-to-repreview'
    signed = await canvas_client.post(source_path, params=params, json={
        'action': 'approve', 'decision_id': 'sign-stale-proposal', 'expected_revision': revision, 'group_ids': group_ids,
    })
    assert signed.is_success and len(signed.json()['data']['conflicts']) == 5, signed.text
    initial_turn = (await turns())[0]
    decisions = {item['group_ids'][0]: item['decision_id']
                 for item in initial_turn['approval_audit'] if item['outcome'] == 'conflict'}
    # Match the API session's flush behavior when registering and reading the new batch.
    canvas_client.canvas_sessions.configure(autoflush=False)
    if not reuse_versions and not converge:
        explanation = await observe_canvas_turn(canvas_client, path, json={
            'request_id': 'explain-delete', 'text': '删除前后有哪些变化',
            'confirmation_question': {'card_id': 'preview-5', 'groups': [{
                'source_id': initial_turn['request_id'], 'group_id': group_ids[-1], 'decision_id': decisions[group_ids[-1]],
            }]},
        })
        assert explanation.receipt.is_success, explanation.receipt.text
        assert explanation.detail['reply'] == '第五张卡片在预演后已被手动编辑。'
        assert (await canvas_client.get(path, params=params)).json()['data']['revision'] == changed
    conflict_choices = [{'source_id': initial_turn['request_id'], 'group_id': group_id,
                         'decision_id': decisions[group_id], 'action': 'repreview'} for group_id in group_ids]
    if reuse_versions:
        edge = {'id': 'manually-linked-preview', **connection}
        draft['edges'] = [*draft.get('edges', []), edge]
        draft['input_order'] = {**draft.get('input_order', {}), 'preview-target': {'text': [edge['id']]}}
        changed = await save('finish-link-manually', changed, draft)
        first_group = await canvas_client.post(source_path, params=params, json={
            'action': 'repreview_conflicts', 'decision_id': 'already-linked', 'expected_revision': changed,
            'confirmation_text': '预演已有连线的组', 'conflict_choices': conflict_choices[:1],
        })
        assert first_group.is_success, first_group.text
        revised = {**conflict_choices[1], 'action': 'revise', 'card_id': 'preview-2', 'feedback': '调整第二张建议'}
        seeded = await canvas_client.post(source_path, params=params, json={
            'action': 'resolve_conflicts', 'decision_id': 'initial-previews', 'expected_revision': changed,
            'confirmation_text': '先处理另外三项', 'conflict_choices': [revised, *conflict_choices[2:4]],
        })
        assert seeded.is_success, seeded.text
        old_versions = {item['conflict_retry']['group_id']: item for item in await turns() if item.get('conflict_retry')}
        assert set(old_versions) == set(group_ids[:4])
        assert old_versions[group_ids[1]]['proposal']['groups'][0]['edits'][0]['after'] == '修订建议 2'
        cards[1]['text'] = '第二张再次修改'
    if abandon:
        def approve_child(index):
            group_id = group_ids[index]
            return canvas_client.post(proposal_path + old_versions[group_id]['request_id'], params=params, json={
                'action': 'approve', 'decision_id': f'approve-before-abandon-{index}', 'expected_revision': changed,
                'group_ids': [group_id],
            })

        written = await approve_child(0)
        assert written.is_success and written.json()['data']['receipt'], written.text
        executing, release = asyncio.Event(), asyncio.Event()
        execute = assistant_versioned_approval.execute_assistant_edit_request
        close = assistant_conflict_confirmation.close_pending_conflict_version

        async def hold_execution(*args):
            executing.set()
            await release.wait()
            return await execute(*args)

        async def fail_close(*args, **kwargs):
            closed = await close(*args, **kwargs)
            if args[-1] == group_ids[3]:
                raise HTTPException(409, '暂时无法关闭待审批版本')
            return closed

        with monkeypatch.context() as delayed_worker:
            delayed_worker.setattr(assistant_versioned_approval, 'execute_assistant_edit_request', hold_execution)
            delayed_worker.setattr(assistant_conflict_confirmation, 'close_pending_conflict_version', fail_close)
            approval = asyncio.create_task(approve_child(1))
            try:
                await asyncio.wait_for(executing.wait(), timeout=5)
                [signed_child] = [turn for turn in await turns() if turn['request_id'] == old_versions[group_ids[1]]['request_id']]
                before = (await canvas_client.get(path, params=params)).json()['data']
                changed = await save('edit-after-approved', before['revision'], {
                    **before['document'], 'cards': [
                        {**card, 'text': '批准后我再编辑'} if card['id'] == 'preview-2' else card
                        for card in before['document']['cards']
                    ],
                })
                choices = [{**choice, 'action': 'abandon',
                            'pending_version_ids': [old_versions[choice['group_id']]['request_id']]
                            if choice['group_id'] in old_versions else []} for choice in conflict_choices[1:]]
                command = {'action': 'resolve_conflicts', 'decision_id': 'abandon-remaining', 'expected_revision': changed,
                           'confirmation_text': '放弃剩余改动', 'conflict_choices': choices}
                for _ in range(2):
                    abandoned = await canvas_client.post(source_path, params=params, json=command)
                    assert abandoned.is_success, abandoned.text

                history = await turns()
                root = next(turn for turn in history if turn['request_id'] == initial_turn['request_id'])
                [summary] = [turn for turn in history if turn.get('confirmation_submission')
                             and turn['text'] == '放弃剩余改动']
                assert [(issue['group_id'], issue['reason']) for issue in summary['confirmation_issues']] == [
                    (group_ids[3], '暂时无法关闭待审批版本'),
                ]
                assert {entry['group_ids'][0] for entry in root['approval_audit'] if entry.get('abandoned')} == {
                    group_ids[2], group_ids[4],
                }
                versions = {turn['request_id']: turn for turn in history if turn.get('conflict_retry')}
                assert [versions[old_versions[group_id]['request_id']]['proposal']['state'] for group_id in group_ids[:4]] == [
                    'applied', 'pending', 'superseded', 'pending',
                ]
                active = versions[old_versions[group_ids[1]]['request_id']]
                assert active['approval_audit'] == signed_child['approval_audit']
                assert [entry['outcome'] for entry in active['approval_audit']] == ['approved']
                late = await approve_child(2)
                assert late.status_code == 409, late.text
            finally:
                release.set()
                continued = await asyncio.wait_for(approval, timeout=5)
        assert continued.is_success and len(continued.json()['data']['conflicts']) == 1, continued.text
        current = (await canvas_client.get(path, params=params)).json()['data']
        changed = await save('edit-before-replacing-preview', current['revision'], {
            **current['document'], 'cards': [
                {**card, 'text': '第四张再次修改'} if card['id'] == 'preview-4' else card
                for card in current['document']['cards']
            ],
        })
        replaced = await canvas_client.post(source_path, params=params, json={
            'action': 'repreview_conflicts', 'decision_id': 'replacement-before-abandon', 'expected_revision': changed,
            'confirmation_text': '更新第四组预演', 'conflict_choices': [conflict_choices[3]],
        })
        assert replaced.is_success, replaced.text
        [replacement] = [turn for turn in await turns() if (turn.get('conflict_retry') or {}).get('group_id') == group_ids[3]
                         and turn['proposal']['state'] == 'pending']
        assert replacement['request_id'] != old_versions[group_ids[3]]['request_id']
        stale = await canvas_client.post(source_path, params=params, json={
            **command, 'decision_id': 'stale-abandon', 'confirmation_text': '使用旧范围放弃第四组',
            'conflict_choices': [choices[2]],
        })
        assert stale.is_success, stale.text
        refreshed = await turns()
        [stale_submission] = [turn for turn in refreshed if turn['text'] == '使用旧范围放弃第四组']
        assert stale_submission['confirmation_issues'][0]['group_id'] == group_ids[3]
        assert next(turn for turn in refreshed if turn['request_id'] == replacement['request_id'])['proposal']['state'] == 'pending'
        retry = await canvas_client.post(source_path, params=params, json={
            **command, 'decision_id': 'retry-remaining', 'confirmation_text': '放弃第四组',
            'conflict_choices': [{**choices[2], 'pending_version_ids': [replacement['request_id']]}],
        })
        assert retry.is_success, retry.text
        after_retry = await turns()
        assert {entry['group_ids'][0] for entry in after_retry[0]['approval_audit'] if entry.get('abandoned')} == set(group_ids[2:])
        active = next(turn for turn in after_retry if turn['request_id'] == signed_child['request_id'])
        assert [(entry['outcome'], entry['decision_id']) for entry in active['approval_audit']] == [
            ('conflict', signed_child['approval_audit'][0]['decision_id']),
        ]
        final = (await canvas_client.get(path, params=params)).json()['data']
        assert final['revision'] == changed
        assert {card['id']: card['text'] for card in final['document']['cards']
                if card['type'] == 'content.text' and card['id'].startswith('preview-')} == {
            'preview-1': '新值 1', 'preview-2': '批准后我再编辑', 'preview-3': '手动改动',
            'preview-4': '第四张再次修改', 'preview-5': '手动改动',
        }
        return
    cards[3]['text'] = '新值 4'
    current = await save('resolve-some-manually', changed, {**draft, 'cards': [*base, cards[0], cards[1], cards[3]]})
    command = {'action': 'repreview_conflicts', 'decision_id': 'preview-all', 'expected_revision': current,
               'confirmation_text': '全部重新预演', 'conflict_choices': conflict_choices}
    for _ in range(2):
        preview = await canvas_client.post(source_path, params=params, json=command)
        assert preview.is_success, preview.text
    before = (await canvas_client.get(path, params=params)).json()['data']
    assert before['revision'] == current
    history = await turns()
    [summary] = [turn for turn in history if turn.get('confirmation_submission') and turn['text'] == command['confirmation_text']]
    assert [issue['group_id'] for issue in summary['confirmation_issues']] == group_ids[2:3]
    assert {entry['group_ids'][0] for entry in history[0]['approval_audit'] if entry.get('already_satisfied')} == set(group_ids[3:])
    versions = {turn['request_id']: turn for turn in history if turn.get('conflict_retry')}
    assert len(summary['conflict_preview_versions']) == 2
    if reuse_versions:
        visible = {versions[version_id]['conflict_retry']['group_id']: version_id
                   for version_id in summary['conflict_preview_versions']}
        assert visible[group_ids[0]] == old_versions[group_ids[0]]['request_id']
        assert visible[group_ids[1]] != old_versions[group_ids[1]]['request_id']
        replacement = versions[visible[group_ids[1]]]['proposal']['groups'][0]['edits'][0]
        assert replacement['before'] == '第二张再次修改'
        assert replacement['after'] == '修订建议 2'
        for group_id in group_ids[1:4]:
            closed_id = old_versions[group_id]['request_id']
            assert versions[closed_id]['proposal']['state'] == 'superseded'
            obsolete = await canvas_client.post(proposal_path + closed_id, params=params, json={
                'action': 'approve', 'decision_id': f'approve-closed-{group_id}', 'expected_revision': current,
                'group_ids': [versions[closed_id]['proposal']['groups'][0]['id']],
            })
            assert obsolete.status_code == 409, obsolete.text
    choices = [{'source_id': version_id, 'group_id': versions[version_id]['proposal']['groups'][0]['id'],
                'action': 'approve'} for version_id in summary['conflict_preview_versions']]
    if converge:
        resolved_document = before['document']
        next(card for card in resolved_document['cards'] if card['id'] == 'preview-1')['text'] = '新值 1'
        current = await save('manual-before-second-approval', current, resolved_document)
    approval = {'action': 'approve_conflict_versions', 'decision_id': 'approve-preview-all', 'expected_revision': current,
                'confirmation_text': '批准两项重新预演的改动', 'confirmation_version_choices': choices}
    invalid = await canvas_client.post(proposal_path + summary['request_id'], params=params, json={
        **approval, 'confirmation_version_choices': [*choices, {**choices[0], 'source_id': initial_turn['request_id']}],
    })
    assert invalid.status_code == 422
    approval_path = proposal_path + summary['request_id']
    executed = await canvas_client.post(approval_path, params=params, json=approval)
    assert executed.is_success, executed.text
    recorded = executed.json()['data']
    assert len(recorded['confirmation_applied_groups']) == (1 if converge else 2)
    replay = await canvas_client.post(approval_path, params=params, json=approval)
    assert replay.is_success, replay.text
    assert replay.json()['data']['receipt'] == recorded['receipt']
    assert replay.json()['data']['confirmation_applied_groups'] == recorded['confirmation_applied_groups']
    altered = await canvas_client.post(approval_path, params=params, json={
        **approval, 'confirmation_version_choices': [{**choices[0], 'action': 'reject'}, *choices[1:]],
    })
    assert altered.status_code == 409, altered.text
    final = (await canvas_client.get(path, params=params)).json()['data']
    assert final['revision'] == current + (1 if converge else 2)
    if reuse_versions:
        assert [item['id'] for item in final['document']['edges'] if item['source_card'] == 'preview-1'] == [edge['id']]
    assert {card['id']: card['text'] for card in final['document']['cards']
            if card['type'] == 'content.text' and card['id'].startswith('preview-')} == {
        'preview-1': '新值 1', 'preview-2': '修订建议 2' if reuse_versions else '新值 2', 'preview-4': '新值 4',
    }
    assert [item['text'] for item in await turns() if item.get('confirmation_submission')] == (
        ['预演已有连线的组', '先处理另外三项'] if reuse_versions else []
    ) + [
        '全部重新预演', '批准两项重新预演的改动',
    ]
    outcome = next(item for item in await turns() if item['text'] == approval['confirmation_text'])
    assert [result['status'] for result in outcome['confirmation_outcomes']] == [
        'already_satisfied' if converge else 'applied', 'applied',
    ]


@pytest_asyncio.fixture
async def assistant_edit_model(canvas_client):
    async with canvas_client.canvas_sessions.begin() as db:
        provider = await db.get(Provider, 'canvas-provider')
        provider.api_key = 'local-test-key'
        model = await db.get(Model, 'canvas-text')
        model.capability_profile = {'tool_calling': {'declaration': 'supported'}}
        settings = await db.get(ModelSettings, 1)
        had_settings = settings is not None
        previous = settings.default_text_model_id if settings else None
        if settings:
            settings.default_text_model_id = model.id
        else:
            db.add(ModelSettings(id=1, default_text_model_id=model.id))
    try:
        yield
    finally:
        async with canvas_client.canvas_sessions.begin() as db:
            settings = await db.get(ModelSettings, 1)
            if had_settings:
                settings.default_text_model_id = previous
            else:
                await db.delete(settings)


@pytest.mark.asyncio
@pytest.mark.usefixtures('assistant_edit_model')
@pytest.mark.parametrize(('card', 'target', 'path'), [
    ({'id': 'target', 'type': 'review.check', 'name': '共享要求'},
     {'kind': 'acceptance_requirement', 'requirement_id': 'proposed'}, ('acceptance_requirements', 0, 'content')),
    ({'id': 'target', 'type': 'content.text', 'text': '旧正文'}, {'kind': 'card_text'}, ('text',)),
    ({'id': 'target', 'type': 'model.image', 'prompt': {'segments': [
        {'kind': 'text', 'id': 'prompt', 'text': '旧正文'},
    ]}}, {'kind': 'model_prompt_segment', 'segment_id': 'prompt'}, ('prompt', 'segments', 0, 'text')),
    ({'id': 'target', 'type': 'direction.shot', 'visible_result': {'text': '旧正文'}},
     {'kind': 'design_text_field', 'field_name': 'visible_result'}, ('visible_result', 'text')),
])
async def test_assistant_edits_catalog_text_fields(canvas_client, monkeypatch, card, target, path):
    if card['type'].startswith('direction.'):
        canvas = (await seed_scene_canvas(canvas_client, '/canvases/p', json={'name': '分镜画布'})).json()['data']
        url = canvas_url(f"/canvases/p/{canvas['id']}")
    else:
        canvas = (await canvas_client.post('/canvases', json={'name': 'Editable'})).json()['data']
        url = f"/canvases/{canvas['id']}"
    assistant = append_canvas_path(url, '/assistant')
    draft = {**canvas['document'], 'cards': [*canvas['document'].get('cards', []), card]}
    saved = (await canvas_client.put(url, json={
        'request_id': 'initial', 'expected_revision': canvas['revision'], 'document': draft,
    })).json()['data']
    draft = (await canvas_client.get(url)).json()['data']['document']
    original_send = httpx.AsyncClient.send

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await original_send(client, request, **kwargs)
        body = json.loads(request.content)
        result_count = sum(message['role'] == 'tool' for message in body['messages'])
        tool_call = result_count < 2
        message = {'role': 'assistant', 'content': '已给出修改建议'}
        if tool_call:
            name = 'preview_canvas_changes' if result_count else 'read_canvas'
            arguments = _batch_field({'card_id': 'target', 'target': target, 'text': '新正文'}) if result_count else {}
            message['tool_calls'] = [{
                'id': name, 'type': 'function', 'function': {'name': name, 'arguments': json.dumps(arguments)},
            }]
        return httpx.Response(200, request=request, json={
            'id': 'answer', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
            'choices': [{'index': 0, 'finish_reason': 'tool_calls' if tool_call else 'stop', 'message': message}],
        })

    def value(document):
        result = next(item for item in document['cards'] if item['id'] == 'target')
        for key in path:
            result = result[key]
        return result

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    response = await observe_canvas_turn(canvas_client, assistant, json={
        'request_id': 'edit-text', 'text': '把所选卡的文字改为新正文',
        'context': {'draft': draft, 'revision': saved['revision'], 'scope': 'selection', 'card_ids': ['target']},
    })
    assert response.receipt.status_code == 202, response.receipt.text
    if target['kind'] == 'acceptance_requirement':
        assert response.detail['proposal']['before'] == ''
        cards = (await canvas_client.get(url)).json()['data']['document']['cards']
        assert not next(item for item in cards if item['id'] == 'target').get('acceptance_requirements')
    else:
        assert response.detail['proposal']['before'] == '旧正文'
        assert value((await canvas_client.get(url)).json()['data']['document']) == '旧正文'
    decided = await canvas_client.post(canvas_chat_action_url(url, '/proposals/edit-text'), json={
        'action': 'approve', 'expected_revision': saved['revision'],
    })
    assert decided.status_code == 200, decided.text
    assert value((await canvas_client.get(url)).json()['data']['document']) == '新正文'


@pytest.mark.asyncio
@pytest.mark.usefixtures('assistant_edit_model')
@pytest.mark.parametrize('scene_owned,canvas_client', [
    (False, 'sqlite'), (True, 'sqlite'), ('groups', 'sqlite'), ('late', 'sqlite'), ('restart', 'mysql'),
    ('conflict-replay', 'sqlite'), ('conflict-replay', 'mysql'),
], indirect=['canvas_client'])
async def test_assistant_edit_requires_approval_and_replays_original_save(canvas_client, monkeypatch, scene_owned, tmp_path):
    grouped = scene_owned in ('groups', 'late', 'restart', 'conflict-replay')
    if scene_owned is True:
        canvas = (await seed_scene_canvas(canvas_client, '/canvases/p', json={'name': '分镜画布'})).json()['data']
        url = canvas_url(f"/canvases/p/{canvas['id']}")
        card = {'id': 'target', 'type': 'direction.shot', 'visible_result': {'text': '快速推近'}}
        target = {'kind': 'design_text_field', 'field_name': 'visible_result'}
    else:
        canvas = (await canvas_client.post('/canvases', json={'name': '自由画布'})).json()['data']
        url = f"/canvases/{canvas['id']}"
        card = {'id': 'target', 'type': 'model.video', 'prompt': {'segments': [
            {'kind': 'text', 'id': 'first', 'text': '快速推近'}, {'kind': 'text', 'id': 'second', 'text': '午夜蓝光'},
            *([{'kind': 'text', 'id': 'third', 'text': '中景'}] if grouped else []),
        ]}}
        target = {'kind': 'video_prompt_segment', 'segment_id': 'first'}
    draft = {**canvas['document'], 'cards': [*canvas['document'].get('cards', []), card]}
    saved = await canvas_client.put(url, json={'request_id': 'initial', 'expected_revision': canvas['revision'], 'document': draft})
    assert saved.status_code == 200, saved.text
    revision = saved.json()['data']['revision']
    assistant = append_canvas_path(url, '/assistant')
    original_send = httpx.AsyncClient.send

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await original_send(client, request, **kwargs)
        body = json.loads(request.content)
        question = next(item['content'] for item in reversed(body['messages']) if item['role'] == 'user')
        results = [m['tool_call_id'] for m in body['messages'] if m['role'] == 'tool']
        if not results:
            name, args = 'read_canvas', {}
        elif grouped and 'call-preview_canvas_changes' not in results:
            name, args = 'preview_canvas_changes', _batch_fields({'groups': [
                {'title': '运镜', 'edits': [
                    {'card_id': 'target', 'target': target, 'text': '慢推'},
                    {'card_id': 'target', 'target': {'kind': 'video_prompt_segment', 'segment_id': 'third'}, 'text': '近景'},
                ]},
                {'title': '灯光', 'edits': [{'card_id': 'target', 'target': {
                    'kind': 'video_prompt_segment', 'segment_id': 'second'}, 'text': '暖光'}]},
            ]})
        elif not grouped and 'call-preview_canvas_changes' not in results:
            name, args = (None, None) if question == '这种镜头怎么拍？' else (
                'preview_canvas_changes', _batch_field({'card_id': 'target', 'target': target,
                                        'text': '缓慢推近' if question == '速度再慢一些' else '稍慢推近'}),
            )
        else:
            name, args = None, None
        if scene_owned == 'late' and 'call-preview_canvas_changes' in results:
            card['prompt']['segments'][0]['text'] = '手动环绕'
            changed = await canvas_client.put(url, json={
                'request_id': 'late-manual', 'expected_revision': revision, 'document': draft,
            })
            assert changed.is_success, changed.text
        message = {'role': 'assistant', 'content': '已给出修改建议'}
        if name:
            message = {'role': 'assistant', 'tool_calls': [{
                'id': f'call-{name}', 'type': 'function',
                'function': {'name': name, 'arguments': json.dumps(args)},
            }]}
        return httpx.Response(200, request=request, json={
            'id': 'answer', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
            'choices': [{'index': 0, 'finish_reason': 'tool_calls' if name else 'stop', 'message': message}],
        })

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    source = {'request_id': 'edit-speed', 'text': '把这张卡的推近放慢',
              'context': {'draft': draft, 'revision': revision, 'scope': 'selection', 'card_ids': ['target']}}
    proposal = await observe_canvas_turn(canvas_client, assistant, json=source)
    assert proposal.receipt.status_code == 202, proposal.receipt.text
    if scene_owned == 'late':
        [remaining] = proposal.detail['proposal']['groups']
        assert remaining['title'] == '灯光'
        assert proposal.detail['proposal_issues'][0]['group'] == 1
        decided = await canvas_client.post(canvas_chat_action_url(assistant, '/proposals/edit-speed'), json={
            'action': 'approve', 'expected_revision': revision + 1, 'group_ids': [remaining['id']],
        })
        assert decided.is_success, decided.text
        actual = (await canvas_client.get(url)).json()['data']['document']['cards'][0]['prompt']['segments']
        assert [part['text'] for part in actual] == ['手动环绕', '暖光', '中景']
        return
    if grouped:
        groups = proposal.detail['proposal']['groups']
        assert [item['title'] for item in groups] == ['运镜', '灯光']
        assert (await read_canvas_chat_snapshot(canvas_client, assistant)).json()['data']['history']['turns'][0]['proposal']['groups'] == groups
        card['prompt']['segments'][0]['text'] = '手动环绕'
        change = await canvas_client.put(url, json={
            'request_id': 'manual', 'expected_revision': revision, 'document': {**draft, 'name': '手动改名'},
        })
        assert change.status_code == 200, change.text
        if scene_owned == 'conflict-replay':
            decision_url = canvas_chat_action_url(assistant, '/proposals/edit-speed')
            decision = {'action': 'approve', 'expected_revision': revision,
                        'group_ids': [groups[0]['id']], 'decision_id': 'first-approval'}
            first = await canvas_client.post(decision_url, json=decision)
            assert first.status_code == 200, first.text
            prior = first.json()['data']
            assert prior['receipt'] is None
            assert prior['conflicts'][0]['current'] == '手动环绕'

            history = (await read_canvas_chat_snapshot(canvas_client, assistant)).json()['data']['history']['turns'][0]
            conflict = next(entry for entry in history['approval_audit'] if entry['outcome'] == 'conflict')
            retry_context = {'scope': 'canvas', 'revision': change.json()['data']['revision'],
                             'draft': (await canvas_client.get(url)).json()['data']['document']}
            retry_command = {'request_id': 'fresh-conflict', 'text': '仍采用建议值', 'context': retry_context,
                             'conflict_retry': {'source_id': 'edit-speed', 'group_id': groups[0]['id'],
                                                'decision_id': conflict['decision_id']}}
            retry_turn = await observe_canvas_turn(canvas_client, url, json=retry_command)
            assert retry_turn.receipt.status_code == 202, retry_turn.receipt.text
            assert retry_turn.detail['conflict_retry'] == retry_command['conflict_retry']
            assert retry_turn.detail['proposal']['groups'][0]['edits'][0]['before'] == '手动环绕'
            assert (await canvas_client.get(url)).json()['data']['revision'] == retry_context['revision']
            replay_retry = await observe_canvas_turn(canvas_client, url, json=retry_command)
            assert replay_retry.detail['request_id'] == 'fresh-conflict'
            assert (await observe_canvas_turn(canvas_client, url, json={
                **retry_command, 'request_id': 'different-click-for-same-conflict',
            })).receipt.status_code == 409
            child_url = canvas_chat_action_url(assistant, '/proposals/fresh-conflict')
            fresh_decision = {'expected_revision': retry_context['revision'], 'group_ids': [groups[0]['id']]}
            automated = await canvas_client.post(child_url, json={
                **fresh_decision, 'action': 'approve', 'approval_mode': 'automatic',
                'decision_id': 'automatic-fresh-conflict',
            })
            assert automated.status_code == 422, automated.text
            reject_retry = await canvas_client.post(child_url, json={
                **fresh_decision, 'action': 'reject', 'decision_id': 'reject-fresh-conflict',
            })
            assert reject_retry.status_code == 200, reject_retry.text

            keep = {'action': 'keep_current', 'expected_revision': change.json()['data']['revision'],
                    'group_ids': [groups[0]['id']], 'decision_id': conflict['decision_id']}
            kept = await canvas_client.post(decision_url, json=keep)
            assert kept.status_code == 409, kept.text
            history = (await read_canvas_chat_snapshot(canvas_client, assistant)).json()['data']['history']['turns'][0]
            conflict = next(entry for entry in history['approval_audit'] if entry['outcome'] == 'conflict')
            assert conflict['abandoned'] is True
            assert (await canvas_client.get(url)).json()['data']['document']['cards'][0]['prompt']['segments'][0]['text'] == '手动环绕'

            card['prompt']['segments'][0]['text'] = '快速推近'
            restored = await canvas_client.put(url, json={
                'request_id': 'restore', 'expected_revision': change.json()['data']['revision'], 'document': draft,
            })
            assert restored.status_code == 200, restored.text
            replay = await canvas_client.post(decision_url, json=decision)
            assert replay.status_code == 200, replay.text
            assert replay.json()['data']['conflicts'] == prior['conflicts']
            assert replay.json()['data']['receipt'] is None
            assert (await canvas_client.get(url)).json()['data']['revision'] == restored.json()['data']['revision']
            assert (await canvas_client.get(append_canvas_path(url, '/runtime'))).json()['data']['runs'] == []

            retry = await canvas_client.post(decision_url, json={
                **decision, 'decision_id': 'new-approval', 'expected_revision': restored.json()['data']['revision'],
            })
            assert retry.status_code == 409, retry.text
            current = (await canvas_client.get(url)).json()['data']
            fresh = await observe_canvas_turn(canvas_client, assistant, json={**source, 'request_id': 'refreshed-edit',
                'context': {**source['context'], 'revision': current['revision'], 'draft': current['document']}})
            assert fresh.receipt.status_code == 202, fresh.receipt.text
            refreshed = await canvas_client.post(canvas_chat_action_url(assistant, '/proposals/refreshed-edit'), json={
                **decision, 'decision_id': 'new-preview-approval', 'expected_revision': current['revision'],
            })
            assert refreshed.status_code == 200, refreshed.text
            assert refreshed.json()['data']['receipt']['revision'] == current['revision'] + 1
            assert refreshed.json()['data']['canvas']['document']['cards'][0]['prompt']['segments'][0]['text'] == '慢推'
            replay = await canvas_client.post(decision_url, json=decision)
            assert replay.json()['data']['conflicts'] == prior['conflicts']
            assert replay.json()['data']['receipt'] is None
            assert replay.json()['data']['proposal'] == prior['proposal']
            reused = await canvas_client.post(decision_url, json={**decision, 'action': 'reject'})
            assert reused.status_code == 409
            return
        decision_url = canvas_chat_action_url(assistant, '/proposals/edit-speed')
        decision = {'action': 'approve', 'expected_revision': revision,
                    'group_ids': [group['id'] for group in groups]}
        if scene_owned == 'restart':
            result = await _restart_and_replay(tmp_path, url, decision, groups)
        else:
            result = await canvas_client.post(decision_url, json=decision)
        assert result.status_code == 200, result.text
        data = result.json()['data']
        assert [item['state'] for item in data['proposal']['groups']] == ['superseded', 'applied']
        assert data['conflicts'][0]['current'] == '手动环绕'
        assert data['canvas']['document']['name'] == '手动改名'
        actual = data['canvas']['document']['cards'][0]['prompt']['segments']
        assert [part['text'] for part in actual] == ['手动环绕', '暖光', '中景']
        assert (await canvas_client.post(decision_url, json=decision)).json() == result.json()
        return
    guidance = await observe_canvas_turn(canvas_client, assistant, json={**source, 'request_id': 'guidance', 'text': '这种镜头怎么拍？'})
    assert guidance.receipt.status_code == 202, guidance.receipt.text
    assert guidance.detail['proposal'] is None
    revised = await observe_canvas_turn(canvas_client, assistant, json={
        **source, 'request_id': 'revised', 'revises': 'edit-speed', 'text': '速度再慢一些',
    })
    assert revised.receipt.status_code == 202, revised.receipt.text
    assert revised.detail['revises'] == 'edit-speed'
    preview = revised.detail['proposal']
    assert (preview['card_id'], preview['before'], preview['after'], preview['state']) == (
        'target', '快速推近', '缓慢推近', 'pending',
    )
    assert (await canvas_client.get(url)).json()['data']['revision'] == revision
    decision = {'action': 'approve', 'expected_revision': revision}
    superseded = canvas_chat_action_url(url, '/proposals/edit-speed')
    assert (await canvas_client.post(superseded, json=decision)).status_code == 409
    unwanted = await observe_canvas_turn(canvas_client, assistant, json={**source, 'request_id': 'unwanted'})
    assert unwanted.receipt.status_code == 202, unwanted.receipt.text
    rejections = canvas_chat_action_url(url, '/proposals/unwanted')
    rejected = await canvas_client.post(rejections, json={**decision, 'action': 'reject'})
    assert rejected.json()['data']['proposal']['state'] == 'rejected'
    assert (await canvas_client.get(url)).json()['data']['revision'] == revision
    decision_url = canvas_chat_action_url(url, '/proposals/revised')
    confirmed = await canvas_client.post(decision_url, json=decision)
    assert confirmed.status_code == 200, confirmed.text
    confirmation = confirmed.json()['data']
    assert confirmation['proposal']['state'] == 'applied'
    assert confirmation['receipt']['revision'] == revision + 1
    assert (await canvas_client.post(decision_url, json=decision)).json() == confirmed.json()
    reopened = (await canvas_client.get(url)).json()['data']
    actual = next(c for c in reopened['document']['cards'] if c['id'] == 'target')
    if scene_owned is True:
        assert actual['visible_result']['text'] == '缓慢推近'
    else:
        assert [part['text'] for part in actual['prompt']['segments']] == ['缓慢推近', '午夜蓝光']
    assert (await canvas_client.get(append_canvas_path(url, '/runtime'))).json()['data']['runs'] == []


@asynccontextmanager
async def _live_mysql_app(tmp_path, storage_env):
    """Start the real HTTP and Worker processes against the isolated test DB."""
    env = {
        **os.environ,
        **storage_env,
        'DATABASE_URL': isolated_database_url(),
        'JELLYFISH_DEV_RUNTIME_DIR': str(tmp_path / 'identities'),
        'ASSISTANT_APPROVAL_COMMITTED_MARKER': str(tmp_path / 'committed'),
    }
    validate_worker_environment(env)
    with socket.socket() as listener:
        listener.bind(('127.0.0.1', 0))
        port = listener.getsockname()[1]
    backend = Path(__file__).resolve().parents[1]
    with (tmp_path / 'processes.log').open('ab') as log:
        api = await asyncio.create_subprocess_exec(
            sys.executable, '-m', 'uvicorn', 'tests.canvas_assistant_restart_server:app', '--port', str(port),
            cwd=backend, env=env, stdout=log, stderr=log,
        )
        worker = None
        try:
            worker = start_test_worker(env, stdout=log, stderr=log)
            async with httpx.AsyncClient(base_url=f'http://127.0.0.1:{port}', trust_env=False, timeout=15) as client:
                async with asyncio.timeout(15):
                    while True:
                        try:
                            if (await client.get('/health')).status_code == 200:
                                break
                        except httpx.ConnectError:
                            pass
                        await asyncio.sleep(.1)
                    worker_identity = tmp_path / 'identities' / 'worker.json'
                    while (not worker_identity.is_file()
                           or json.loads(worker_identity.read_text())['pid'] != worker.pid):
                        await asyncio.sleep(.1)
                yield client
        finally:
            if api.returncode is None:
                api.kill()
            if worker is not None:
                if worker.poll() is None:
                    worker.kill()
                await asyncio.gather(api.wait(), asyncio.to_thread(worker.wait))
            else:
                await api.wait()


async def _restart_and_replay(tmp_path, url, decision, groups):
    storage_env = isolated_storage_environment()
    path = '/api/v1/studio/generation-canvases/' + url.rsplit('/', 1)[-1] + '/assistant'
    async with _live_mysql_app(tmp_path, storage_env) as client:
        history = (await read_canvas_chat_snapshot(client, path)).json()['data']['history']['turns']
        assert history[0]['proposal']['groups'] == groups

    decision_url = canvas_chat_action_url(path, '/proposals/edit-speed')
    async with _live_mysql_app(tmp_path, storage_env) as client:
        waiting = asyncio.create_task(client.post(decision_url, json=decision, headers={'x-test-drop-receipt': '1'}))
        try:
            async with asyncio.timeout(10):
                while not (tmp_path / 'committed').is_file():
                    if waiting.done():
                        pytest.fail(f'Approval unexpectedly delivered its receipt: {waiting.result().text}')
                    await asyncio.sleep(.1)
        finally:
            waiting.cancel()
            await asyncio.gather(waiting, return_exceptions=True)
    async with _live_mysql_app(tmp_path, storage_env) as client:
        replay = await client.post(decision_url, json=decision)
        assert replay.status_code == 200, replay.text
        assert replay.json()['data']['receipt']['revision'] == decision['expected_revision'] + 2
        return replay


@pytest.mark.asyncio
async def test_canvas_approval_mode_is_persisted_per_canvas(canvas_client):
    first = (await canvas_client.post('/canvases', json={'name': '同名'})).json()['data']['id']
    second = (await canvas_client.post('/canvases', json={'name': '同名'})).json()['data']['id']
    first_url = f'/canvases/{first}/assistant'
    second_url = f'/canvases/{second}/assistant'
    assert (await read_canvas_chat_snapshot(canvas_client, first_url)).json()['data']['history']['approval_mode'] == 'manual'
    enabled = await canvas_client.patch(first_url + '/approval', json={'approval_mode': 'automatic'})
    assert enabled.status_code == 200, enabled.text
    assert (await read_canvas_chat_snapshot(canvas_client, first_url)).json()['data']['history']['approval_mode'] == 'automatic'
    assert (await read_canvas_chat_snapshot(canvas_client, second_url)).json()['data']['history']['approval_mode'] == 'manual'
    disabled = await canvas_client.patch(first_url + '/approval', json={'approval_mode': 'manual'})
    assert disabled.status_code == 200, disabled.text
    assert (await read_canvas_chat_snapshot(canvas_client, first_url)).json()['data']['history']['approval_mode'] == 'manual'


@pytest.mark.asyncio
@pytest.mark.usefixtures('assistant_edit_model')
@pytest.mark.parametrize('action', ['edit', 'prompt', 'replacement', 'preview-only', 'edit-conflict', 'edit-write-conflict', 'delete', 'release', 'release-selection', 'delete-with-extra'])
async def test_auto_approval_follows_user_words_and_preserves_conflicts(canvas_client, monkeypatch, action):
    canvas = (await canvas_client.post('/canvases', json={'name': '自动审批'})).json()['data']
    url = f"/canvases/{canvas['id']}"
    assistant = url + '/assistant'
    card: dict[str, object] = {'id': 'target', 'type': 'model.video', 'prompt': {'segments': [
        {'kind': 'text', 'id': 'first', 'text': '快速推近'},
    ]}}
    draft = {**canvas['document'], 'cards': [card]}
    extra_change = action == 'delete-with-extra'
    if extra_change:
        action = 'delete'
        draft['cards'].append({'id': 'extra', 'type': 'content.text', 'text': '保持原文'})
    preview_only = action == 'preview-only'
    conflict = action == 'edit-conflict'
    write_conflict = action == 'edit-write-conflict'
    replacement = action == 'replacement'
    prompt = action in ('prompt', 'replacement')
    if action in ('edit', 'edit-conflict', 'edit-write-conflict', 'preview-only'):
        card = {'id': 'target', 'type': 'content.text', 'text': '快速推近'}
        draft['cards'] = [card]
    if conflict or write_conflict or preview_only or prompt:
        action = 'edit'
    selected_only = action == 'release-selection'
    if selected_only:
        action = 'release'
    if action == 'delete' and not extra_change:
        draft['cards'].append({'id': 'shot', 'type': 'direction.shot',
                               'production_positions': [{'position_id': 'take-1', 'purpose': 'segment'}],
                               'productions': [{'model_card_id': 'target', 'position_id': 'take-1', 'role': 'segment'}]})
    if action == 'release':
        # 独立素材绑定可单独解除，不涉及删除提示词正文片段。
        card['type'] = 'model.image'
        draft['cards'].append({'id': 'reference', 'type': 'model.image'})
        draft['edges'] = [{'id': 'linked', 'source_card': 'reference', 'source_port': 'image',
                           'target_card': 'target', 'target_port': 'image'}]
        draft['input_order'] = {'target': {'image': ['linked']}}
        card['input_bindings'] = [{'id': 'selected-image', 'input_port': 'image', 'source': {
            'canvas_id': canvas['id'], 'card_id': 'reference', 'port_id': 'image', 'position': 0,
        }}]
        draft['cards'].append({**card, 'id': 'other-take'})
        draft['edges'].append({**draft['edges'][0], 'id': 'other-link', 'target_card': 'other-take'})
        draft['input_order']['other-take'] = {'image': ['other-link']}
    saved = await canvas_client.put(url, json={'request_id': 'initial', 'expected_revision': 0, 'document': draft})
    assert saved.status_code == 200, saved.text
    revision = saved.json()['data']['revision']
    assert (await canvas_client.patch(assistant + '/approval', json={'approval_mode': 'automatic'})).status_code == 200
    initial = {'revision': revision, 'draft': draft, 'scope': 'selection', 'card_ids': ['target']}
    if action in ('release', 'delete') and not selected_only:
        initial = {**initial, 'scope': 'canvas', 'card_ids': []}
    name = 'preview_canvas_changes'
    target = {'edit': {'kind': 'video_prompt_segment', 'segment_id': 'first'} if prompt else {'kind': 'card_text'},
              'delete': {'kind': 'delete_card'},
              'release': {'kind': 'release_binding', 'binding_id': 'selected-image'}}[action]
    original_send = httpx.AsyncClient.send
    reviews = []

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await original_send(client, request, **kwargs)
        body = json.loads(request.content)
        if any('独立的画布审批复核员' in item['content'] for item in body['messages'] if item['role'] == 'system'):
            reviews.append(json.loads(body['messages'][-1]['content']))
            assert not body.get('tools')
            return httpx.Response(200, request=request, json={
                'id': 'independent-review', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
                'choices': [{'index': 0, 'finish_reason': 'stop', 'message': {'role': 'assistant',
                    'content': '{"decision":"approve","reason":"用户明确指定了原操作"}'}}],
            })
        count = sum(message['role'] == 'tool' for message in body['messages'])
        call = 'read_canvas' if count == 0 else name if count == 1 else None
        message = {'role': 'assistant', 'content': '准备了修改建议'}
        if call:
            args = {} if count == 0 else {'card_id': 'target', 'target': target}
            if count and action == 'edit':
                args = _batch_field({**args, 'text': '缓慢推近'})
            elif count:
                changes = [{'kind': 'remove', **args}]
                if extra_change:
                    changes.append({'kind': 'edit_field', 'change': {'card_id': 'extra',
                                    'target': {'kind': 'card_text'}, 'text': '额外的未授权修改'}})
                args = {'groups': [{'title': '清理', 'changes': changes}]}
            message = {'role': 'assistant', 'tool_calls': [{'id': f'call-{call}', 'type': 'function',
                'function': {'name': call, 'arguments': json.dumps(args)}}]}
        return httpx.Response(200, request=request, json={
            'id': 'answer', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
            'choices': [{'index': 0, 'finish_reason': 'tool_calls' if call else 'stop', 'message': message}],
        })

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    inferred = await observe_canvas_turn(canvas_client, assistant, json={'request_id': 'inferred', 'context': initial,
                                                            'text': '整理一下画布' if action != 'edit' else '这种镜头怎么拍？'})
    assert inferred.receipt.status_code == 202, inferred.receipt.text
    assert inferred.detail['automatic_approval'] is False
    group = {'group_ids': ['1']} if action != 'edit' else {}
    decision = {'action': 'approve', 'approval_mode': 'automatic', 'expected_revision': revision, **group}
    inferred_decision = canvas_chat_action_url(assistant, '/proposals/inferred')
    assert (await canvas_client.post(inferred_decision, json=decision)).status_code == (404 if action == 'edit' else 409)
    if action != 'edit':
        rejected = await canvas_client.post(inferred_decision, json={**decision, 'action': 'reject', 'approval_mode': 'manual'})
        assert rejected.status_code == 200, rejected.text
    assert (await canvas_client.get(url)).json()['data']['revision'] == revision

    assert not reviews
    request = {'edit': '把这张卡的推近放慢' if prompt else '把这张卡的正文改为缓慢推近', 'delete': '删除这张卡', 'release': '解除这条引用'}[action]
    if extra_change:
        request = '删除 target'
    if replacement:
        request = '替换这张卡的已有提示词为缓慢推近'
    if preview_only:
        request += '，先给我看改动'
    explicit = await observe_canvas_turn(canvas_client, assistant, json={'request_id': 'explicit', 'context': initial, 'text': request})
    assert explicit.receipt.status_code == 202, explicit.receipt.text
    if preview_only or prompt or (action in ('delete', 'release') and not extra_change):
        assert explicit.detail['automatic_approval'] is False
        assert explicit.detail['generation'] is None
        assert explicit.detail['proposal']['state'] == 'pending'
        denied = await canvas_client.post(canvas_chat_action_url(assistant, '/proposals/explicit'), json=decision)
        assert denied.status_code == 409, denied.text
        assert not reviews
        assert (await canvas_client.get(url)).json()['data']['revision'] == revision
        if action in ('release', 'delete'):
            impact = explicit.detail['proposal']['groups'][0]['edits'][0]['before']
            assert '不移除项目归属' in impact and '不取消任务' in impact and '无法恢复已永久删除的原件' in impact
            if selected_only:
                assert '范围外采用' in impact and 'other-take' not in impact
            elif action == 'release':
                assert 'other-take' in impact
            else:
                assert 'shot/take-1' in impact
            approved = await canvas_client.post(canvas_chat_action_url(assistant, '/proposals/explicit'),
                                                json={**decision, 'approval_mode': 'manual'})
            assert approved.status_code == 200, approved.text
            document = (await canvas_client.get(url)).json()['data']['document']
            cards = {item['id']: item for item in document['cards']}
            if action == 'release':
                assert not cards['target']['input_bindings']
                assert cards['other-take']['input_bindings'][0]['source']['card_id'] == 'reference'
                assert len(document['edges']) == 2
            else:
                assert 'target' not in cards and not cards['shot'].get('productions')
        return
    if extra_change:
        assert len(explicit.detail['proposal']['groups'][0]['edits']) == 2, explicit.receipt.text
        denied = await canvas_client.post(canvas_chat_action_url(assistant, '/proposals/explicit'), json=decision)
        assert denied.status_code == 409, denied.text
        assert not reviews
        assert (await canvas_client.get(url)).json()['data']['document']['cards'][1]['text'] == '保持原文'
        return
    assert explicit.detail['automatic_approval'] is True
    if conflict:
        card['text'] = '手动环绕'
        saved = await canvas_client.put(url, json={'request_id': 'manual', 'expected_revision': revision, 'document': draft})
        assert saved.status_code == 200, saved.text
    if write_conflict:
        # Interleave a real editor request after automatic approval commits and before its write begins.
        from app.services.generation_canvas import assistant_versioned_approval as approvals
        execute = approvals.execute_assistant_edit_request

        async def change_before_execution(*args):
            card['text'] = '手动环绕'
            update = await canvas_client.put(url, json={
                'request_id': 'edit-after-automatic-decision', 'expected_revision': revision, 'document': draft,
            })
            assert update.status_code == 200, update.text
            return await execute(*args)

        monkeypatch.setattr(approvals, 'execute_assistant_edit_request', change_before_execution)
    approval = await canvas_client.post(canvas_chat_action_url(assistant, '/proposals/explicit'), json=decision)
    assert approval.status_code == (409 if conflict else 200), approval.text
    turn = (await read_canvas_chat_snapshot(canvas_client, assistant)).json()['data']['history']['turns'][1]
    assert [item['group_id'] for item in reviews] == ([] if conflict else ['1'])
    if conflict:
        assert turn['approval_audit'] is None and turn['proposal']['state'] == 'pending'
    elif write_conflict:
        entry = turn['approval_audit'][0]
        assert (entry['mode'], entry['outcome']) == ('automatic', 'conflict')
        current = (await canvas_client.get(url)).json()['data']
        kept = await canvas_client.post(canvas_chat_action_url(assistant, '/proposals/explicit'), json={
            'action': 'keep_current', 'expected_revision': current['revision'],
            'decision_id': entry['decision_id'], 'group_ids': entry['group_ids'],
        })
        assert kept.status_code == 200, kept.text
        kept_turn = (await read_canvas_chat_snapshot(canvas_client, assistant)).json()['data']['history']['turns'][1]
        assert kept_turn['approval_audit'] == [{**entry, 'kept_current': True}]
    else:
        entry = turn['approval_audit'][0]
        assert (entry['source_id'], entry['mode'], entry['outcome']) == ('explicit', 'automatic', 'applied')
        assert entry['executor'] == 'canvas-edit-worker'
    output = (await canvas_client.get(url)).json()['data']['document']
    assert output['cards'][0]['text'] == ('手动环绕' if conflict or write_conflict else '缓慢推近')
    assert (await canvas_client.get(url + '/runtime')).json()['data']['runs'] == []


@pytest.mark.asyncio
@pytest.mark.usefixtures('assistant_edit_model')
@pytest.mark.parametrize('case', [
    'ambiguous', 'unavailable', 'truncated', 'reject', 'withdraw', 'regrant', 'new-revision',
    'revoked', 'manual', 'quota', 'offline', 'tool',
])
async def test_independent_review_does_not_override_user_or_canvas_changes(canvas_client, monkeypatch, case):
    from asyncio import Event, create_task, wait_for

    if case == 'revoked':
        from app.api.permissions import get_permission_policy
        from app.core.permissions import ProjectAccess, ProjectPermissionPolicy

        class ProjectRole(ProjectPermissionPolicy):
            access = ProjectAccess.OPERATE

            async def access_for(self, principal, project_id):
                return self.access

        role = ProjectRole()
        monkeypatch.setitem(canvas_client._transport.app.dependency_overrides, get_permission_policy, lambda: role)
        canvas = (await seed_scene_canvas(canvas_client, '/canvases/p', json={'name': '项目复核'})).json()['data']
        url = canvas_url(f"/canvases/p/{canvas['id']}")
    else:
        canvas = (await canvas_client.post('/canvases', json={'name': '独立复核'})).json()['data']
        url = f"/canvases/{canvas['id']}"
    assistant = url + '/assistant'
    proposal_url = canvas_chat_action_url(assistant, '/proposals/reviewable')
    document = {**canvas['document'], 'cards': [{
        'id': 'target', 'type': 'content.text', 'text': '快速推近',
    }]}
    saved = await canvas_client.put(url, json={
        'request_id': 'init', 'expected_revision': canvas['revision'], 'document': document,
    })
    revision = saved.json()['data']['revision']
    await canvas_client.patch(assistant + '/approval', json={'approval_mode': 'automatic'})
    real_send = httpx.AsyncClient.send
    reviews = []
    reviewer_entered, release_reviewer = Event(), Event()

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await real_send(client, request, **kwargs)
        body = json.loads(request.content)
        messages = body['messages']
        tools = {item['tool_call_id'] for item in messages if item['role'] == 'tool'}
        answer = {'role': 'assistant', 'content': '修改建议已准备'}
        reviewing_request = any('独立的画布审批复核员' in item['content'] for item in messages if item['role'] == 'system')
        if reviewing_request:
            assert not body.get('tools')
            reviews.append(json.loads(messages[-1]['content'])['group_id'])
            reviewer_entered.set()
            await release_reviewer.wait()
            answer['content'] = '无效复核结果' if case == 'unavailable' else '{"decision":"approve","reason":"命中指定字段"}'
            if case in ('quota', 'offline'):
                return httpx.Response(429 if case == 'quota' else 503, request=request,
                                      json={'error': {'message': case, 'type': 'insufficient_quota' if case == 'quota' else 'unavailable'}})
            if case == 'manual':
                answer['content'] = '{"decision":"manual","reason":"拒绝自动通过，需确认幅度"}'
            if case == 'tool':
                answer['tool_calls'] = [{'id': 'unexpected', 'type': 'function',
                                         'function': {'name': 'read_canvas', 'arguments': '{}'}}]
            if case == 'ambiguous':
                answer['content'] = '{"decision":"manual","decision":"approve","reason":"需要核对"}'
        elif 'edit' not in tools:
            name = 'preview_canvas_changes' if tools else 'read_canvas'
            args = _batch_field({'card_id': 'target', 'target': {'kind': 'card_text'},
                    'text': '缓慢推近'}) if tools else {}
            answer = {'role': 'assistant', 'tool_calls': [{
                'id': 'edit' if tools else 'context', 'type': 'function',
                'function': {'name': name, 'arguments': json.dumps(args)},
            }]}
        return httpx.Response(200, request=request, json={
            'id': 'review-answer', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
            'choices': [{'index': 0, 'finish_reason': 'length' if reviewing_request and case == 'truncated'
                         else 'tool_calls' if 'tool_calls' in answer else 'stop',
                         'message': answer}],
        })

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    preview = await observe_canvas_turn(canvas_client, assistant, json={
        'request_id': 'reviewable', 'text': '把这张卡的正文改为缓慢推近',
        'context': {'revision': revision, 'draft': document, 'scope': 'selection', 'card_ids': ['target']},
    })
    assert preview.detail['automatic_approval']
    choice = {'action': 'approve', 'approval_mode': 'automatic', 'decision_id': 'automatic-1',
              'expected_revision': revision}
    reviewing = create_task(canvas_client.post(proposal_url, json=choice))
    try:
        await wait_for(reviewer_entered.wait(), timeout=4)
        if case == 'revoked':
            role.access = ProjectAccess.READ
        elif case == 'reject':
            assert (await canvas_client.post(proposal_url, json={
                **choice, 'action': 'reject', 'approval_mode': 'manual', 'decision_id': 'manual-rejection',
            })).status_code == 200
        elif case in ('withdraw', 'regrant'):
            assert (await canvas_client.patch(assistant + '/approval', json={'approval_mode': 'manual'})).status_code == 200
            if case == 'regrant':
                assert (await canvas_client.patch(assistant + '/approval', json={'approval_mode': 'automatic'})).status_code == 200
        elif case == 'new-revision':
            assert (await canvas_client.put(url, json={
                'request_id': 'edit-during-review', 'expected_revision': revision,
                'document': {**document, 'name': '用户先改了画布'},
            })).status_code == 200
    finally:
        release_reviewer.set()
        result = await reviewing
    current = (await canvas_client.get(url)).json()['data']
    assert current['document']['cards'][0]['text'] == '快速推近'
    if case == 'revoked':
        assert result.status_code == 403, result.text
        assert (await canvas_client.post(proposal_url, json={
            **choice, 'approval_mode': 'manual', 'decision_id': 'manual-approval',
        })).status_code == 403
        turn = (await read_canvas_chat_snapshot(canvas_client, assistant)).json()['data']['history']['turns'][0]
        assert turn['approval_audit'] is None
        assert turn['proposal'] == preview.detail['proposal']
    elif case in ('ambiguous', 'unavailable', 'truncated', 'manual', 'quota', 'offline', 'tool'):
        assert result.status_code == 200, result.text
        review = result.json()['data']['automatic_review']
        assert review['status'] == ('manual_required' if case == 'manual' else 'unavailable')
        if case == 'manual':
            assert review['reason'] == '拒绝自动通过，需确认幅度'
        assert (await canvas_client.post(proposal_url, json=choice)).json() == result.json()
        assert (await canvas_client.post(proposal_url, json={
            **choice, 'approval_mode': 'manual', 'decision_id': 'manual-approval',
        })).json()['data']['proposal']['state'] == 'applied'
    else:
        assert result.status_code == 409, result.text
        proposal = (await read_canvas_chat_snapshot(canvas_client, assistant)).json()['data']['history']['turns'][0]['proposal']
        assert proposal['state'] == ('rejected' if case == 'reject' else 'pending')
    assert reviews == ['1']


@pytest.mark.asyncio
@pytest.mark.usefixtures('assistant_edit_model')
@pytest.mark.parametrize('create,decision', [(False, 'approve'), (True, 'reject'), (True, 'approve'), (False, 'invalid')])
async def test_assistant_prepare_acceptance_card_without_running(canvas_client, monkeypatch, create, decision):
    canvas = (await canvas_client.post('/canvases', json={'name': '验收准备'})).json()['data']
    url = f"/canvases/{canvas['id']}"
    cards = [{'id': 'brief', 'type': 'content.text', 'text': '右手握伞'},
             {'id': 'other', 'type': 'content.text', 'text': '左手握伞'}]
    doc = {**canvas['document'], 'cards': cards, 'display_titles': {'card:brief': '动作', 'card:other': '动作'}}
    edge = {'source_card': 'brief', 'source_port': 'check_basis', 'target_card': 'check', 'target_port': 'check_basis'}
    if not create:
        cards.append({'id': 'check', 'type': 'review.check'})
        doc.update(edges=[{'id': 'observe', **edge}], input_order={'check': {'check_basis': ['observe']}})
    initial = await canvas_client.put(url, json={'request_id': 'initial', 'expected_revision': canvas['revision'], 'document': doc})
    revision = initial.raise_for_status().json()['data']['revision']
    doc = (await canvas_client.get(url)).json()['data']['document']
    original = httpx.AsyncClient.send
    reads = []
    source = {'canvas_id': canvas['id'], 'card_id': 'brief', 'port_id': 'text', 'position': 0}

    if decision == 'invalid':
        source['card_id'] = 'other'

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await original(client, request, **kwargs)
        body = json.loads(request.content)
        results = [message for message in body['messages'] if message['role'] == 'tool']
        changes = [{'kind': 'add_card', 'reference': 'check', 'card': {'kind': 'add_catalog_card', 'card_type': 'review.check'}},
                   {'kind': 'connect_cards', **edge}] if create else []
        changes.append({'kind': 'edit_field', 'change': {'card_id': 'check', 'text': '检查持伞动作',
                        'target': {'kind': 'acceptance_requirement', 'requirement_id': 'hand', 'sources': [source]}}})
        if len(results) == 1:
            reads.append(json.loads(results[0]['content']))
        message = {'role': 'assistant', 'content': '准备验收要求，等待确认'}
        if len(results) < 2:
            tool = 'preview_canvas_changes' if results else 'read_canvas'
            arguments = {'groups': [{'title': '准备验收', 'changes': changes}]} if results else {}
            message['tool_calls'] = [{'id': tool, 'type': 'function', 'function': {'name': tool, 'arguments': json.dumps(arguments)}}]
        return httpx.Response(200, request=request, json={
            'id': 'reply', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
            'choices': [{'index': 0, 'finish_reason': 'tool_calls' if len(results) < 2 else 'stop', 'message': message}],
        })

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    if decision == 'approve':
        enabled = await canvas_client.patch(url + '/assistant/approval', json={'approval_mode': 'automatic'})
        assert enabled.status_code == 200
    response = await observe_canvas_turn(canvas_client, append_canvas_path(url, '/assistant'), json={
        'request_id': 'prepare', 'text': '只准备验收要求，检查持伞动作，不执行',
        'context': {'draft': doc, 'revision': revision, 'scope': 'canvas', 'card_ids': []},
    })
    if decision == 'invalid':
        assert not response.detail.get('proposal')
        assert (await canvas_client.get(url)).json()['data']['revision'] == revision
        return
    assert response.detail.get('proposal'), response.detail
    if not create:
        review = next(card for card in reads[0]['cards'] if card['id'] == 'check')
        assert [item['source'] for item in review['check_candidates']] == [source]
    assert (await canvas_client.get(url)).json()['data']['revision'] == revision
    if decision == 'approve':
        assert response.detail['automatic_approval'] is False
        blocked = await canvas_client.post(canvas_chat_action_url(url, '/proposals/prepare'), json={
            'action': 'approve', 'approval_mode': 'automatic', 'expected_revision': revision, 'group_ids': ['1'],
        })
        assert blocked.status_code == 409, blocked.text
        assert (await canvas_client.get(url)).json()['data']['revision'] == revision
    result = await canvas_client.post(canvas_chat_action_url(url, '/proposals/prepare'), json={
        'action': decision, 'expected_revision': revision,
    })
    assert result.status_code == 200, result.text
    saved = (await canvas_client.get(url)).json()['data']
    if decision == 'reject':
        assert saved['revision'] == revision
        assert not any(card['type'] == 'review.check' for card in saved['document']['cards'])
    else:
        check, = [card for card in saved['document']['cards'] if card['type'] == 'review.check']
        item, = check['acceptance_requirements']
        assert item['document']['segments'][0]['source'] == source
        assert '检查持伞动作' in item['content']
        assert [(edge['source_card'], edge['target_card']) for edge in saved['document']['edges']] == [('brief', check['id'])]
        assert not (await canvas_client.get(url + '/checks/' + check['id'] + '/reports')).json()['data']
    assert not (await canvas_client.get(url + '/runtime')).json()['data']['runs']
