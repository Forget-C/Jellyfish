"""Verify an approved layout stays pending until the current editor reports its outcome."""

import json

import httpx
import pytest

from tests.test_canvas_assistant_edit_api import assistant_edit_model  # pylint: disable=unused-import
from tests.canvas_urls import canvas_params, canvas_url, seed_scene_canvas
from tests.chat_events import canvas_chat_action_url, canvas_chat_url, observe_canvas_turn, read_canvas_chat_snapshot
from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # pylint: disable=unused-import


@pytest.mark.asyncio
@pytest.mark.usefixtures('assistant_edit_model')
@pytest.mark.parametrize('canvas_client', ['sqlite'], indirect=True)
@pytest.mark.parametrize('delete_project', [False, True])
@pytest.mark.parametrize('stop_outcome', [None, 'applied', 'stale'])
async def test_layout_approval_survives_reload_and_records_one_editor_receipt(canvas_client, monkeypatch, delete_project, stop_outcome):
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
    response = await observe_canvas_turn(canvas_client, assistant, json=source)
    assert response.receipt.status_code == 202, response.receipt.text
    proposal = response.detail['layout']
    assert proposal['state'] == 'proposed'
    session = canvas_chat_url(assistant)
    decision = canvas_chat_action_url(assistant, '/layout/layout')
    assert (await canvas_client.post(decision, json={'action': 'applied'})).status_code == 409
    approved = await canvas_client.post(decision, json={'action': 'approve'})
    assert approved.json()['data']['state'] == 'waiting'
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
    claimed = await canvas_client.post(decision, json={'action': 'claim'})
    assert claimed.json()['data']['state'] == 'executing'
    await assert_layout_blocks_deletion()
    assert (await canvas_client.post(decision, json={'action': 'claim'})).json() == claimed.json()
    action = stop_outcome or 'applied'
    if stop_outcome:
        stopped = await canvas_client.post(canvas_chat_action_url(assistant, '/turns/layout/stop/snapshot'))
        assert stopped.is_success, stopped.text
        [turn, _] = stopped.json()['data']['turns']
        assert turn['stopped'] and turn['layout']['state'] == 'executing'
        await assert_layout_blocks_deletion()
        assert (await canvas_client.post(decision, json={'action': 'approve'})).status_code == 409
        assert (await canvas_client.post(decision, json={'action': 'claim'})).json() == claimed.json()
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
