"""Verify typed canvas structure previews, approval and video compilation."""

import io
import json

import httpx
from PIL import Image
import pytest

from app.models.llm import Model
from app.services.execution_limits import OPERATION_LIMITS
from tests.canvas_urls import append_canvas_path, canvas_url, seed_scene_canvas
from tests.chat_events import (canvas_chat_action_url, observe_canvas_turn, read_canvas_chat_snapshot,
                              read_canvas_events, save_canvas_for_chat)
from tests.test_canvas_assistant_edit_api import assistant_edit_model  # pylint: disable=unused-import
from tests.test_canvas_assistant_media_api import recorded_media_storage  # pylint: disable=unused-import
from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # pylint: disable=unused-import


def test_new_video_duration_contract_preserves_integer_semantics():
    from pydantic import ValidationError

    from app.schemas.canvas_assistant_edit import ProposedBatchModelCard

    def video(seconds):
        return ProposedBatchModelCard.model_validate({'kind': 'add_model_card', 'modality': 'video', 'seconds': seconds})

    normalized = video(3.0)
    assert type(normalized.seconds) is int and normalized.seconds == 3
    assert video(normalized.seconds) == normalized == video(3.0)
    for invalid in (2.5, 3.0000000000000004, 0.0, -2.0, True, '2.5'):
        with pytest.raises(ValidationError):
            video(invalid)


def mock_structure_reply(monkeypatch, change, reviews=None):
    """Respond to the assistant against the public supplier tool interface."""
    original_send = httpx.AsyncClient.send

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await original_send(client, request, **kwargs)
        body = json.loads(request.content)
        if reviews is not None and not body.get('tools'):
            reviews.append(json.loads(body['messages'][-1]['content']))
            return httpx.Response(200, request=request, json={
                'id': 'independent-review', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
                'choices': [{'index': 0, 'finish_reason': 'stop', 'message': {'role': 'assistant',
                    'content': '{"decision":"approve","reason":"原话与预演一致"}'}}],
            })
        tools = [m['tool_call_id'] for m in body['messages'] if m['role'] == 'tool']
        call = ('read_canvas', {}) if not tools else (
            (('preview_canvas_changes', {'groups': change}) if isinstance(change, list)
             else ('preview_canvas_structure', {'change': change})) if 'structure' not in tools else None
        )
        outcome = next((m['content'] for m in body['messages'] if m.get('tool_call_id') == 'structure'), '')
        if '当前画布不允许' in outcome and outcome.startswith('{'):
            outcome = json.loads(outcome)['issues'][0]
        message = {'role': 'assistant', 'content': outcome if '当前画布不允许' in outcome else '事项请确认'}
        if call:
            message = {'role': 'assistant', 'tool_calls': [{
                'id': 'read' if not tools else 'structure', 'type': 'function',
                'function': {'name': call[0], 'arguments': json.dumps(call[1])},
            }]}
        return httpx.Response(200, request=request, json={
            'id': 'answer', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
            'choices': [{'index': 0, 'finish_reason': 'tool_calls' if call else 'stop', 'message': message}],
        })

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)


async def send_structure(client, url, canvas, text, *, target=None, files=None, request_id='structure'):
    context = {'draft': canvas['document'], 'revision': canvas['revision'], 'scope': 'canvas'}
    if target:
        context.update(scope='selection', card_ids=[target])
    result = await observe_canvas_turn(client, append_canvas_path(url, '/assistant'), json={
        'request_id': request_id, 'text': text, 'context': context, 'attachment_file_ids': files or [],
    })
    assert result.receipt.status_code == 202, result.receipt.text
    return result.detail


async def approve_structure(client, url, canvas, proposal):
    assert proposal is not None
    return await client.post(canvas_chat_action_url(url, '/proposals/structure'), json={
        'action': 'approve', 'expected_revision': canvas['revision'], 'group_ids': [proposal['groups'][0]['id']],
    })


@pytest.mark.asyncio
@pytest.mark.usefixtures('assistant_edit_model')
@pytest.mark.parametrize('include_valid_group', [False, True, None])
async def test_design_survives_a_failed_native_preview(canvas_client, monkeypatch, include_valid_group):
    canvas = (await canvas_client.post('/canvases', json={'name': '创作交付'})).json()['data']
    url = f"/canvases/{canvas['id']}/assistant"
    design = '从空镜切到近景，停留半拍后再跟随人物。'
    groups = [{'title': '未知目标', 'changes': [{'kind': 'edit_field', 'change': {
        'card_id': 'missing', 'target': {'kind': 'card_text'}, 'text': '不能写入不存在的卡片',
    }}]}]
    if include_valid_group:
        groups.append({'title': 'S04 镜头备注', 'changes': [{'kind': 'add_card', 'reference': 'note',
                       'card': {'kind': 'add_text_card', 'text': 'S04 / 10 秒。保持人物在画面右侧'}}]})
    original = httpx.AsyncClient.send

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await original(client, request, **kwargs)
        payload = json.loads(request.content)
        receipts = {message['tool_call_id'] for message in payload['messages'] if message['role'] == 'tool'}
        answer = {'role': 'assistant', 'content': '预演已结束。'}
        if receipts and include_valid_group is None:
            answer = {'role': 'assistant', 'content': design}
        elif 'preview' not in receipts:
            call_id, name, args = ('preview', 'preview_canvas_changes', {'groups': groups}) if receipts else (
                'read', 'read_canvas', {},
            )
            answer = {'role': 'assistant', 'content': design if receipts else None, 'tool_calls': [{
                'id': call_id, 'type': 'function', 'function': {'name': name, 'arguments': json.dumps(args)},
            }]}
        return httpx.Response(200, request=request, json={'id': 'design', 'object': 'chat.completion',
            'created': 1, 'model': payload['model'], 'choices': [{'index': 0, 'message': answer,
            'finish_reason': 'tool_calls' if 'tool_calls' in answer else 'stop'}]})

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    result = await observe_canvas_turn(canvas_client, url, json={
        'request_id': 'design', 'text': '把这套镜头设计写入画布', 'context': {
            'draft': canvas['document'], 'revision': canvas['revision'], 'scope': 'canvas',
        },
    })
    assert result.receipt.status_code == 202, result.receipt.text
    history = (await read_canvas_chat_snapshot(canvas_client, url)).json()['data']['history']
    for turn in (result.detail, history['turns'][0]):
        assert design in turn['reply']
        if include_valid_group is not None:
            assert turn['proposal_issues'][0]['group'] == 1
        if include_valid_group is False:
            assert '尚未生成可审批的修改' in turn['reply']
        if include_valid_group:
            assert '尚未生成可审批的修改' not in turn['reply']
            assert [group['title'] for group in turn['proposal']['groups']] == ['S04 镜头备注']
        else:
            assert turn['proposal'] is None


@pytest.mark.asyncio
@pytest.mark.usefixtures('assistant_edit_model')
@pytest.mark.parametrize('final_prose', ['收尾用远景保留余韵。', ''])
async def test_design_survives_missing_canvas_read(canvas_client, monkeypatch, final_prose):
    canvas = (await canvas_client.post('/canvases', json={'name': '创作交付'})).json()['data']
    path = f"/canvases/{canvas['id']}"
    design = '从空镜切到人物近景。'
    groups = [{'title': '镜头备注', 'changes': [{'kind': 'add_card', 'reference': 'note',
               'card': {'kind': 'add_text_card', 'text': design}}]}]
    original = httpx.AsyncClient.send

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await original(client, request, **kwargs)
        payload = json.loads(request.content)
        preview = next((message for message in payload['messages'] if message.get('tool_call_id') == 'preview'), None)
        if preview:
            assert json.loads(preview['content'])['proposal']
            answer = {'role': 'assistant', 'content': f'{final_prose}\n\n```json\n{{"groups":[]}}\n```'}
        else:
            answer = {'role': 'assistant', 'content': design, 'tool_calls': [{
                'id': 'preview', 'type': 'function',
                'function': {'name': 'preview_canvas_changes', 'arguments': json.dumps({'groups': groups})},
            }]}
        return httpx.Response(200, request=request, json={'id': 'missing-read', 'object': 'chat.completion',
            'created': 1, 'model': payload['model'], 'choices': [{'index': 0, 'message': answer,
            'finish_reason': 'tool_calls' if 'tool_calls' in answer else 'stop'}]})

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    result = await observe_canvas_turn(canvas_client, path, json={
        'request_id': 'missing-read', 'text': '把这套镜头设计写入画布', 'context': {
            'draft': canvas['document'], 'revision': canvas['revision'], 'scope': 'canvas',
        },
    })
    assert result.receipt.status_code == 202, result.receipt.text
    assert result.event['type'] == 'turn.completed'
    history = (await read_canvas_chat_snapshot(canvas_client, path)).json()['data']['history']
    for turn in (result.detail, history['turns'][0]):
        assert turn['reply'].count(design) == 1
        if final_prose:
            assert final_prose in turn['reply']
        assert '"groups"' not in turn['reply']
        assert '尚未生成可审批的修改' in turn['reply']
        assert turn['proposal'] is None
    saved = (await canvas_client.get(path)).json()['data']
    assert saved['revision'] == canvas['revision'] and saved['document']['cards'] == []


@pytest.mark.asyncio
@pytest.mark.usefixtures('assistant_edit_model')
@pytest.mark.parametrize('structured', [None, 'flat', 'nested'])
@pytest.mark.parametrize('write_request', ['写入画布', '按此方案继续'])
async def test_write_canvas_from_chat_prepares_a_real_preview(canvas_client, monkeypatch, structured, write_request):
    if structured == "nested":
        monkeypatch.setitem(OPERATION_LIMITS, "requests", 1)
    async with canvas_client.canvas_sessions.begin() as db:
        model = await db.get(Model, 'canvas-text')
        model.capability_profile = {'tool_calling': False}
    canvas = (await canvas_client.post('/canvases', json={'name': '旧方案画布'})).json()['data']
    url = f"/canvases/{canvas['id']}"
    assistant = url + '/assistant'
    provider_input = []
    original_send = httpx.AsyncClient.send

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await original_send(client, request, **kwargs)
        body = json.loads(request.content)
        provider_input.append(body['messages'])
        if len(provider_input) == 1:
            content = '方案：镜头 01 用慢速推近。'
        elif structured:
            card = {'reference': 'shot-01', 'card': {'kind': 'add_text_card', 'text': '镜头 01 用慢速推近。'}}
            payload = {'change': card} if structured == 'nested' else card
            content = json.dumps({'reply': '原方案 1 镜，本次覆盖 1 镜。' if write_request == '按此方案继续' else '已发起写入请求', 'groups': [{'title': '镜头方案', 'changes': [
                {'kind': 'add_card', **payload},
            ]}]})
        else:
            content = '已发起写入请求，请等待。'
        return httpx.Response(200, request=request, json={
            'id': 'answer', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
            'choices': [{'index': 0, 'finish_reason': 'stop', 'message': {'role': 'assistant', 'content': content}}],
        })

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    for request_id, message in [('plan', '先给一个镜头方案'), ('write', write_request)]:
        command = {'request_id': request_id, 'text': message}
        if request_id == 'write':
            command['context'] = {'draft': canvas['document'], 'revision': canvas['revision'], 'scope': 'canvas'}
        response = await observe_canvas_turn(canvas_client, assistant, json=command)
        assert response.receipt.status_code == 202, response.receipt.text
    turn = response.detail
    assert ('groups' in str(provider_input[-1])) and ('方案：镜头 01 用慢速推近。' in str(provider_input[-1]))
    assert '可独立编辑的镜头数' in str(provider_input[-1])
    assert turn['context']['scope'] == 'canvas'
    assert '已发起写入请求' not in turn['reply']
    assert bool(turn['proposal']) is bool(structured)
    if structured:
        expected = '原方案 1 镜，本次覆盖 1 镜。' if write_request == '按此方案继续' else '已准备提案，请核对待审批的改动。'
        assert turn['reply'] == expected
        assert turn['proposal']['state'] == 'pending'
    else:
        assert '没有生成可审批的修改提案' in turn['reply']
    assert (await canvas_client.get(url)).json()['data']['revision'] == canvas['revision']
    missing_scope = await observe_canvas_turn(canvas_client, assistant, json={'request_id': 'without-scope', 'text': '写入画布'})
    assert missing_scope.receipt.status_code == 202, missing_scope.receipt.text
    assert '没有收到画布范围' in missing_scope.detail['reply']
    assert len(provider_input) == 2
    if structured == 'nested':
        approved = await canvas_client.post(canvas_chat_action_url(assistant, '/proposals/write'), json={
            'action': 'approve', 'expected_revision': canvas['revision'], 'group_ids': ['1'],
        })
        assert approved.status_code == 200, approved.text
        saved = (await canvas_client.get(url)).json()['data']
        assert saved['revision'] == canvas['revision'] + 1
        assert [card['text'] for card in saved['document']['cards']] == ['镜头 01 用慢速推近。']



@pytest.mark.asyncio
@pytest.mark.usefixtures('assistant_edit_model')
@pytest.mark.parametrize('scene,native_tools,field_conflict', [
    (False, True, False), (False, False, False), (False, True, True), (True, True, False), (True, False, False),
])
async def test_batch_proposal_edits_creates_and_connects_atomically(canvas_client, monkeypatch, scene, native_tools, field_conflict):
    if not native_tools:
        async with canvas_client.canvas_sessions.begin() as db:
            model = await db.get(Model, 'canvas-text')
            model.capability_profile = {'tool_calling': {'declaration': 'unsupported'}}
    if scene:
        canvas = (await seed_scene_canvas(canvas_client, '/canvases/p', json={'name': '画布'})).json()['data']
        url = canvas_url(f"/canvases/p/{canvas['id']}")
    else:
        canvas = (await canvas_client.post('/canvases', json={'name': '画布'})).json()['data']
        url = f"/canvases/{canvas['id']}"
    document = dict(canvas['document'], cards=[
        {'id': 'notes', 'type': 'content.text', 'text': '初稿'}, {'id': 'target', 'type': 'model.text'},
    ], display_titles={} if scene else {'card:notes': '旧标题'})
    saved = await canvas_client.put(url, json={
        'request_id': 'setup', 'expected_revision': canvas['revision'], 'document': document,
    })
    assert saved.status_code == 200, saved.text
    canvas = (await canvas_client.get(url)).json()['data']
    groups = [{'title': '整理说明与参考来源', 'changes': [
        {'kind': 'edit_field', 'change': {'card_id': 'notes', 'target': {'kind': 'card_text'}, 'text': '定稿'}},
        {'kind': 'add_card', 'reference': 'new-notes', 'display_title': '画面参考',
         'card': {'kind': 'add_text_card', 'text': '新增参考'}},
        {'kind': 'edit_field', 'change': {'card_id': 'new-notes', 'target': {'kind': 'card_text'}, 'text': '最终参考'}},
        {'kind': 'add_card', 'reference': 'hero', 'card': {'kind': 'add_catalog_card', 'card_type': 'reference.character'}},
        {'kind': 'edit_field', 'change': {'card_id': 'hero', 'target': {'kind': 'reference_name'}, 'text': '主角'}},
        {'kind': 'connect_cards', 'source_card': 'new-notes', 'source_port': 'text',
         'target_card': 'target', 'target_port': 'text'},
        {'kind': 'edit_field', 'change': {'card_id': 'notes', 'target': {'kind': 'card_display_title'}, 'text': '分镜正文'}},
        {'kind': 'add_card', 'reference': 'image', 'card': {'kind': 'add_catalog_card', 'card_type': 'content.image'}},
        {'kind': 'add_card', 'reference': 's07', 'display_title': 'S07｜人物出现',
         'card': {'kind': 'add_model_card', 'modality': 'video', 'seconds': 8, 'prompt': '第 3 秒，人物出现在画面中央。'}},
        {'kind': 'add_card', 'reference': 's08', 'display_title': 'S08｜转身',
         'card': {'kind': 'add_model_card', 'modality': 'video', 'prompt': '人物转身。'}},
        {'kind': 'add_card', 'reference': 'tail', 'card': {'kind': 'add_catalog_card', 'card_type': 'processor.last_frame'}},
        {'kind': 'connect_cards', 'source_card': 'image', 'source_port': 'image', 'target_card': 'hero', 'target_port': 'image_source'},
        {'kind': 'connect_cards', 'source_card': 'hero', 'source_port': 'image', 'target_card': 's07', 'target_port': 'subject_image'},
        {'kind': 'connect_cards', 'source_card': 's07', 'source_port': 'video', 'target_card': 'tail', 'target_port': 'video'},
        {'kind': 'connect_cards', 'source_card': 'tail', 'source_port': 'image', 'target_card': 's08', 'target_port': 'first_frame'},
    ]}]
    if not native_tools:
        edge = groups[0]['changes'][5]
        groups[0]['changes'][5] = {'kind': 'connect_cards', 'change': {key: val for key, val in edge.items() if key != 'kind'}}
    real_send = httpx.AsyncClient.send

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await real_send(client, request, **kwargs)
        body = json.loads(request.content)
        assert 'processor.last_frame' in body['messages'][0]['content']
        completed = [m.get('tool_call_id') for m in body['messages'] if m['role'] == 'tool']
        if not scene and (completed or not native_tools):
            assert any('旧标题' in str(message['content']) for message in body['messages'])
        answer = {'role': 'assistant', 'content': '事项请确认'}
        if not native_tools:
            assert not body.get('tools')
            answer['content'] = json.dumps({'reply': '事项请确认', 'groups': groups}, ensure_ascii=False)
        elif 'batch' not in completed:
            tool = ('batch', 'preview_canvas_changes', {'groups': groups}) if completed else ('read', 'read_canvas', {})
            answer = {'role': 'assistant', 'tool_calls': [{
                'id': tool[0], 'type': 'function', 'function': {'name': tool[1], 'arguments': json.dumps(tool[2])},
            }]}
        return httpx.Response(200, request=request, json={
            'id': 'response', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
            'choices': [{'index': 0, 'finish_reason': 'tool_calls' if 'tool_calls' in answer else 'stop', 'message': answer}],
        })

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    exchange = await send_structure(canvas_client, url, canvas, '把笔记改成定稿，加一张参考卡并连到文本模型')
    proposal = exchange['proposal']
    assert proposal is not None
    changes = proposal['groups'][0]['edits']
    assert [item['target']['kind'] for item in changes[:7]] == [
        'card_text', 'add_canvas_card', 'card_text', 'add_canvas_card', 'reference_name', 'connect_cards', 'card_display_title',
    ]
    new_card_id = changes[1]['card_id']
    assert changes[5]['target']['source_card'] == new_card_id
    assert changes[6]['before'] == ('' if scene else '旧标题')
    shot_creation = next(item for item in changes if item.get('origin_reference') == 's07')
    duration, = [item for item in changes if item['target']['kind'] == 'video_duration']
    assert duration['card_id'] == shot_creation['card_id'] and duration['after'] == '8'
    assert 'seconds' not in shot_creation['target']['card']
    assert exchange['reply'] == '事项请确认'
    assert (await canvas_client.get(url)).json()['data']['document'] == canvas['document']

    if field_conflict:
        document['display_titles']['card:notes'] = '用户手改'
        changed = await canvas_client.put(url, json={
            'request_id': 'manual', 'expected_revision': canvas['revision'], 'document': document,
        })
        assert changed.status_code == 200, changed.text
        canvas = (await canvas_client.get(url)).json()['data']

    snapshot = (await read_canvas_chat_snapshot(canvas_client, url)).json()['data']['history']
    creation = await read_canvas_events(canvas_client, url)
    assert [item['type'] for item in creation if item['type'] in ('turn.completed', 'proposal.created', 'approval.decided', 'execution.blocked', 'execution.succeeded')] == ['turn.completed', 'proposal.created']
    assert all(item['occurred_at'] for item in creation)
    assert any(item['detail']['progress']['revision'] == exchange['context']['revision']
               for item in creation if item['type'] == 'turn.accepted')
    assert creation[-1]['detail']['proposal']['state'] == 'pending'

    group = proposal['groups'][0]
    def review_command(card_id, decision_id):
        return {'action': 'approve', 'expected_revision': canvas['revision'], 'group_ids': [group['id']],
                'review_card_id': card_id, 'decision_id': decision_id}
    proposal_url = canvas_chat_action_url(url, f"/proposals/{exchange['request_id']}")
    invalid = await canvas_client.post(proposal_url, json=review_command('outside-group', 'invalid-review'))
    assert invalid.status_code == 422
    review_cards = group['review_cards']
    assert {'notes', new_card_id, changes[3]['card_id']} <= set(review_cards)
    for index, card_id in enumerate(review_cards):
        response = await canvas_client.post(proposal_url, json=review_command(card_id, f'review-{index}'))
        assert response.status_code == 200, response.text
        if index < len(review_cards) - 1:
            assert response.json()['data']['receipt'] is None
            assert (await canvas_client.get(url)).json()['data']['document'] == canvas['document']
            history = (await read_canvas_chat_snapshot(canvas_client, url)).json()['data']['history']
            assert history['turns'][-1]['proposal']['groups'][0]['reviewed_cards'] == review_cards[:index + 1]
    replay = await canvas_client.post(proposal_url, json=review_command('notes', 'review-0'))
    assert replay.status_code == 200
    assert replay.json()['data']['receipt'] is None
    approved = response
    assert approved.status_code == 200, approved.text
    events = await read_canvas_events(canvas_client, url, after=snapshot['cursor'])
    assert [item['type'] for item in events if item['type'] in ('turn.completed', 'proposal.created', 'approval.decided', 'execution.blocked', 'execution.succeeded')] == [
        'approval.decided', 'execution.blocked' if field_conflict else 'execution.succeeded',
    ]
    assert all(event['turn_id'] == exchange['request_id'] for event in events)
    assert all(item['subject'] == 'edit' and item['target_version'] == exchange['request_id']
               and item['group_ids'] == [proposal['groups'][0]['id']] for item in events)
    assert events[-1]['detail']['approval_audit'][-1]['outcome'] == ('conflict' if field_conflict else 'applied')
    result = approved.json()['data']
    assert result['graph_resumed'] is False
    actual = (await canvas_client.get(url)).json()['data']
    if field_conflict:
        assert result['receipt'] is None
        assert [conflict['current'] for conflict in result['conflicts']] == ['用户手改']
        assert result['conflicts'][0]['target']['kind'] == 'card_display_title'
        assert actual['document'] == canvas['document']
    else:
        assert actual['revision'] == canvas['revision'] + 1
        created = {item['origin_reference']: item['card_id'] for item in changes if item.get('origin_reference')}
        assert actual['document']['display_titles'] == {
            'card:notes': '分镜正文', f'card:{new_card_id}': '画面参考',
            f"card:{created['s07']}": 'S07｜人物出现', f"card:{created['s08']}": 'S08｜转身',
        }
        assert {card['id']: card.get('text') for card in actual['document']['cards'] if card['id'] in (
            'notes', 'target', new_card_id, changes[3]['card_id'],
        )} == {
            'notes': '定稿', 'target': None, new_card_id: '最终参考', changes[3]['card_id']: None,
        }
        assert next(card for card in actual['document']['cards'] if card['id'] == changes[3]['card_id'])['name'] == '主角'
        actual_edges = {(edge['source_card'], edge['source_port'], edge['target_card'], edge['target_port'])
                        for edge in actual['document']['edges']}
        expected_edges = {
            (new_card_id, 'text', 'target', 'text'),
            (created['image'], 'image', created['hero'], 'image_source'),
            (created['hero'], 'image', created['s07'], 'subject_image'),
            (created['s07'], 'video', created['tail'], 'video'),
            (created['tail'], 'image', created['s08'], 'first_frame'),
        }
        assert expected_edges <= actual_edges
        assert {(source, target) for source, _, target, _ in actual_edges} == {
            (source, target) for source, _, target, _ in expected_edges
        }
        cards = {card['id']: card for card in actual['document']['cards']}
        assert cards[created['image']].get('file_id') is None
        shot = cards[created['s07']]
        assert [part['text'] for part in shot['prompt']['segments']] == ['第 3 秒，人物出现在画面中央。']
        assert shot['config']['seconds'] == 8 and cards[created['s08']]['config']['seconds'] is None
        assert not shot['input_bindings'] and not cards[created['s08']]['input_bindings']
        replay = await canvas_client.post(proposal_url, json=review_command(review_cards[-1], f'review-{len(review_cards) - 1}'))
        assert replay.status_code == 200 and replay.json()['data']['receipt'] == result['receipt']
        assert (await canvas_client.get(url)).json()['data'] == actual

@pytest.mark.asyncio
@pytest.mark.usefixtures('assistant_edit_model')
async def test_assistant_adds_candidate_connection_without_adopting(canvas_client, monkeypatch):
    canvas = (await canvas_client.post('/canvases', json={'name': '画布'})).json()['data']
    url = f"/canvases/{canvas['id']}"
    document = {**canvas['document'], 'cards': [
        {'id': 'notes', 'type': 'content.text', 'text': '参考正文'}, {'id': 'target', 'type': 'model.text'},
    ]}
    saved = await canvas_client.put(url, json={
        'request_id': 'setup', 'expected_revision': canvas['revision'], 'document': document,
    })
    assert saved.status_code == 200, saved.text
    canvas = (await canvas_client.get(url)).json()['data']
    mock_structure_reply(monkeypatch, {'kind': 'connect_cards', 'source_card': 'notes', 'source_port': 'text',
                                       'target_card': 'target', 'target_port': 'text'})
    exchange = await send_structure(canvas_client, url, canvas, '把笔记连到文本模型')
    assert exchange['proposal']['target']['kind'] == 'connect_cards'
    assert (await canvas_client.get(url)).json()['data']['document'].get('edges', []) == []
    approved = await approve_structure(canvas_client, url, canvas, exchange['proposal'])
    assert approved.status_code == 200, approved.text
    current = (await canvas_client.get(url)).json()['data']['document']
    edge, = current['edges']
    assert (edge['source_card'], edge['source_port'], edge['target_card'], edge['target_port']) == (
        'notes', 'text', 'target', 'text',
    )
    assert current['input_order']['target']['text'] == [edge['id']]
    assert current['cards'][1].get('input_bindings', []) == []


@pytest.mark.asyncio
@pytest.mark.usefixtures('assistant_edit_model')
@pytest.mark.parametrize('target_change', [None, 'removed', 'changed_model', 'replace'])
async def test_approve_reference_as_first_frame(recorded_media_storage, monkeypatch, target_change):
    client = recorded_media_storage
    buffer = io.BytesIO()
    Image.new('RGB', (12, 12), 'red').save(buffer, 'PNG')
    uploaded = await client.post('/files/upload', files={'file': ('红船.png', buffer.getvalue(), 'image/png')})
    assert uploaded.status_code == 201, uploaded.text
    file_id = uploaded.json()['data']['id']
    canvas = (await client.post('/canvases', json={'name': '画布'})).json()['data']
    url = f"/canvases/{canvas['id']}"
    card = {'id': 'shot', 'type': 'model.video', 'model_id': 'canvas-video', 'config': {'ratio': '16:9', 'seconds': 5}}
    document = {**canvas['document'], 'cards': [card]}
    if target_change == 'replace':
        old_file = await client.post('/files/upload', files={'file': ('旧参考.png', buffer.getvalue(), 'image/png')})
        assert old_file.status_code == 201, old_file.text
        document['cards'].append({'id': 'old-image', 'type': 'content.image', 'file_id': old_file.json()['data']['id']})
        document['edges'] = [{'id': 'old-edge', 'source_card': 'old-image', 'source_port': 'image',
                              'target_card': 'shot', 'target_port': 'first_frame'}]
        document['input_order'] = {'shot': {'first_frame': ['old-edge']}}
        card['input_bindings'] = [{'id': 'old-binding', 'input_port': 'first_frame',
                                   'source': {'canvas_id': canvas['id'], 'card_id': 'old-image',
                                              'port_id': 'image', 'position': 0}}]
        card['prompt'] = {'segments': [{'id': 'old-instruction', 'kind': 'instruction', 'command': '首帧参考',
                                      'references': [{'id': 'old-ref', 'kind': 'reference', 'binding_id': 'old-binding'}]}]}
    saved = await client.put(url, json={
        'request_id': 'setup', 'expected_revision': canvas['revision'], 'document': document,
    })
    assert saved.status_code == 200, saved.text
    canvas = (await client.get(url)).json()['data']
    replace = target_change == 'replace'
    kind = 'replace_first_frame' if replace else 'adopt_first_frame'
    mock_structure_reply(monkeypatch, {'kind': kind, 'card_id': 'shot', 'file_id': file_id})
    exchange = await send_structure(client, url, canvas, '换首帧参考' if replace else '把这张图用作首帧',
                                    target='shot', files=[file_id])
    group = exchange['proposal']['groups'][0]
    assert '首帧' in group['title']
    assert file_id in json.dumps(group)
    assert (await client.get(url)).json()['data']['document'] == canvas['document']
    if replace:
        assert group['edits'][0]['before'] == 'old-image'
    if target_change in ('removed', 'changed_model'):
        latest = {**canvas['document'], 'cards': [] if target_change == 'removed' else [{**card, 'model_id': None}]}
        changed = await client.put(url, json={
            'request_id': 'changed', 'expected_revision': canvas['revision'], 'document': latest,
        })
        assert changed.status_code == 200, changed.text
        before = (await client.get(url)).json()['data']
    approved = await approve_structure(client, url, canvas, exchange['proposal'])
    assert approved.status_code == 200, approved.text
    if target_change in ('removed', 'changed_model'):
        assert approved.json()['data']['conflicts'][0]['card_id'] == 'shot'
        assert (await client.get(url)).json()['data'] == before
        return
    saved = approved.json()['data']['canvas']
    source = next(card for card in saved['document']['cards'] if card['type'] == 'content.image' and card['id'] != 'old-image')
    assert source['file_id'] == file_id
    assert any(edge['source_card'] == source['id'] and edge['target_card'] == 'shot'
               and edge['target_port'] == 'first_frame' for edge in saved['document']['edges'])
    precheck = await client.post(url + '/precheck', json={'card_id': 'shot'})
    assert precheck.status_code == 200, precheck.text
    assert precheck.json()['data']['input']['video_media']['frames']['first']['file_id'] == file_id
    if replace:
        assert any(card['id'] == 'old-image' for card in saved['document']['cards'])
        assert any(edge['id'] == 'old-edge' for edge in saved['document']['edges'])


@pytest.mark.asyncio
@pytest.mark.usefixtures('assistant_edit_model')
@pytest.mark.parametrize('scene,change,expected', [
    (False, {'kind': 'add_text_card', 'text': '红船'}, 'content.text'),
    (False, {'kind': 'add_model_card', 'modality': 'image', 'prompt': '安静湖面'}, 'model.image'),
    (False, {'kind': 'add_catalog_card', 'card_type': 'direction.shot'}, 'direction.shot'),
    (True, {'kind': 'add_catalog_card', 'card_type': 'direction.shot'}, 'direction.shot'),
    (False, {'kind': 'add_catalog_card', 'card_type': 'direction.camera'}, None),
    (True, {'kind': 'add_catalog_card', 'card_type': 'direction.camera'}, None),
])
async def test_catalog_limits_assistant_card_creation(canvas_client, monkeypatch, scene, change, expected):
    if scene:
        canvas = (await seed_scene_canvas(canvas_client, '/canvases/p', json={'name': '分镜画布'})).json()['data']
        url = canvas_url(f"/canvases/p/{canvas['id']}")
    else:
        canvas = (await canvas_client.post('/canvases', json={'name': '自由画布'})).json()['data']
        url = f"/canvases/{canvas['id']}"
    mock_structure_reply(monkeypatch, change)
    exchange = await send_structure(canvas_client, url, canvas, '请新建这张卡')
    assert (await canvas_client.get(url)).json()['data']['document'] == canvas['document']
    proposal = exchange['proposal']
    if expected is None:
        assert proposal is None
        assert exchange['reply'] == '当前画布不允许创建此卡，请从目录重新选择'
        return
    approval = await approve_structure(canvas_client, url, canvas, proposal)
    assert approval.status_code == 200, approval.text
    current = (await canvas_client.get(url)).json()['data']
    created = next(card for card in current['document']['cards'] if card['id'] == proposal['card_id'])
    assert created['type'] == expected
    if expected == 'direction.shot':
        assert created['shot_id']


@pytest.mark.asyncio
@pytest.mark.usefixtures('assistant_edit_model')
async def test_revise_one_duration_keeps_dependent_changes_and_independent_decisions(canvas_client, monkeypatch):
    canvas = (await canvas_client.post('/canvases', json={'name': '字段修订'})).json()['data']
    url = f"/canvases/{canvas['id']}"
    document = {**canvas['document'], 'cards': [
        {'id': 'shot', 'type': 'model.video', 'config': {'seconds': 8}, 'prompt': {
            'segments': [{'kind': 'text', 'id': 'prompt', 'text': '继续推进'}],
        }},
        {'id': 'notes', 'type': 'content.text', 'text': '初稿'},
    ]}
    saved = await canvas_client.put(url, json={
        'request_id': 'setup-duration', 'expected_revision': canvas['revision'], 'document': document,
    })
    assert saved.status_code == 200, saved.text
    canvas = (await canvas_client.get(url)).json()['data']
    duration = {'kind': 'edit_field', 'change': {
        'card_id': 'shot', 'target': {'kind': 'video_duration'}, 'text': '5',
    }}
    independent = {'kind': 'edit_field', 'change': {
        'card_id': 'notes', 'target': {'kind': 'card_text'}, 'text': '定稿',
    }}
    dependent = {'kind': 'edit_field', 'change': {
        'card_id': 'shot', 'target': {'kind': 'video_prompt_segment', 'segment_id': 'prompt'}, 'text': '减速推进',
    }}
    real_send = httpx.AsyncClient.send

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await real_send(client, request, **kwargs)
        body = json.loads(request.content)
        messages = body['messages']
        text = [message['content'] for message in messages if message['role'] == 'user'][-1]
        completed = {m['tool_call_id'] for m in messages if m['role'] == 'tool'}
        groups = [{'title': '时长及提示词', 'changes': [duration, dependent]},
                  {'title': '笔记', 'changes': [independent]}]
        if text == '改为 6 秒':
            groups = [{'title': '时长', 'changes': [{
                **duration, 'change': {**duration['change'], 'text': '6'},
            }]}]
        answer = {'role': 'assistant', 'content': '请核对差异'}
        if 'batch-duration' not in completed:
            call = ('batch-duration', 'preview_canvas_changes', {'groups': groups}) if completed else (
                'read-duration', 'read_canvas', {},
            )
            answer = {'role': 'assistant', 'tool_calls': [{
                'id': call[0], 'type': 'function',
                'function': {'name': call[1], 'arguments': json.dumps(call[2])},
            }]}
        return httpx.Response(200, request=request, json={
            'id': 'duration', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
            'choices': [{'index': 0, 'finish_reason': 'tool_calls' if 'tool_calls' in answer else 'stop',
                         'message': answer}],
        })

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    original = await send_structure(canvas_client, url, canvas, '缩短时长并更新提示词，同步笔记')
    assert original['proposal']['groups'][0]['edits'][0]['before'] == '8'
    decide = canvas_chat_action_url(url, f"/proposals/{original['request_id']}")
    approved = await canvas_client.post(decide, json={
        'action': 'approve', 'expected_revision': canvas['revision'], 'group_ids': ['2'],
    })
    assert approved.status_code == 200, approved.text
    canvas = (await canvas_client.get(url)).json()['data']
    revision = await observe_canvas_turn(canvas_client, url, json={
        'request_id': 'field-revision', 'text': '改为 6 秒', 'revises': original['request_id'],
        'revises_field': {'group_id': '1', 'change_index': 0},
        'context': {'draft': canvas['document'], 'revision': canvas['revision'], 'scope': 'selection',
                    'card_ids': ['shot']},
    })
    assert revision.receipt.status_code == 202, revision.receipt.text
    revised = revision.detail
    group, = revised['proposal']['groups']
    assert [(edit['before'], edit['after']) for edit in group['edits']] == [
        ('8', '6'), ('继续推进', '减速推进'),
    ]
    history = (await read_canvas_chat_snapshot(canvas_client, url)).json()['data']['history']['turns']
    assert [group['state'] for group in history[0]['proposal']['groups']] == ['superseded', 'applied']
    assert (await canvas_client.post(decide, json={
        'action': 'approve', 'expected_revision': canvas['revision'], 'group_ids': ['1'],
    })).status_code == 409
    written = await canvas_client.post(canvas_chat_action_url(url, '/proposals/field-revision'), json={
        'action': 'approve', 'expected_revision': canvas['revision'], 'group_ids': [group['id']],
    })
    assert written.status_code == 200, written.text
    cards = written.json()['data']['canvas']['document']['cards']
    assert cards[0]['config']['seconds'] == 6
    assert cards[0]['prompt']['segments'][0]['text'] == '减速推进'
    assert cards[1]['text'] == '定稿'

@pytest.mark.asyncio
@pytest.mark.usefixtures('assistant_edit_model')
async def test_preview_reports_duration_and_structure_errors_without_losing_independent_group(canvas_client, monkeypatch):
    from app.models.llm import Provider
    async with canvas_client.canvas_sessions.begin() as db:
        db.add(Provider(id='duration-provider', provider_key='vidu', name='vidu', base_url='https://video.test'))
        await db.flush()
        db.add(Model(id='fixed-duration-video', name='vidu2.0', category='video', provider_id='duration-provider'))
    created = (await canvas_client.post('/canvases', json={'name': '时长诊断'})).json()['data']
    url = f"/canvases/{created['id']}"
    document = {**created['document'], 'cards': [
        {'id': 'integral', 'type': 'model.video', 'config': {'seconds': 8}},
        {'id': 'fractional', 'type': 'model.video', 'config': {'seconds': 8}},
        {'id': 'restricted', 'type': 'model.video', 'model_id': 'fixed-duration-video', 'config': {'seconds': 4}},
        {'id': 'note', 'type': 'content.text', 'text': '初稿'},
    ]}
    saved = await canvas_client.put(url, json={
        'request_id': 'setup-duration-diagnostics', 'expected_revision': created['revision'], 'document': document,
    })
    assert saved.status_code == 200, saved.text
    canvas = (await canvas_client.get(url)).json()['data']
    groups = [
        {'title': '等值整数', 'changes': [{'kind': 'edit_field', 'change': {
            'card_id': 'integral', 'target': {'kind': 'video_duration'}, 'text': '3.0',
        }}]},
        {'title': '保留设计时长', 'changes': [{'kind': 'edit_field', 'change': {
            'card_id': 'fractional', 'target': {'kind': 'video_duration'}, 'text': '2.5',
        }}]},
        {'title': '结构不完整', 'changes': [{'kind': 'edit_field', 'change': {
            'card_id': 'note', 'target': {'kind': 'card_text'},
        }}]},
        {'title': '模型限制', 'changes': [{'kind': 'edit_field', 'change': {
            'card_id': 'restricted', 'target': {'kind': 'video_duration'}, 'text': '3.0',
        }}]},
        {'title': '新视频小数时长', 'changes': [{'kind': 'add_card', 'reference': 'fractional-creation',
            'card': {'kind': 'add_model_card', 'modality': 'video', 'seconds': 2.5}}]},
        {'title': '图片不接受时长', 'changes': [{'kind': 'add_card', 'reference': 'image-creation',
            'card': {'kind': 'add_model_card', 'modality': 'image', 'seconds': 5}}]},
        {'title': '新视频整数等值', 'changes': [{'kind': 'add_card', 'reference': 'integral-creation',
            'card': {'kind': 'add_model_card', 'modality': 'video', 'seconds': 3.0, 'prompt': '逆光'}}]},
    ]
    tool_receipts = []
    original_send = httpx.AsyncClient.send

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await original_send(client, request, **kwargs)
        body = json.loads(request.content)
        completed = {m['tool_call_id']: m['content'] for m in body['messages'] if m['role'] == 'tool'}
        if 'batch-diagnostics' in completed:
            tool_receipts.append(json.loads(completed['batch-diagnostics']))
            message = {'role': 'assistant', 'content': '设计时长保留 2.5 秒。'}
        else:
            name, identity, args = ('preview_canvas_changes', 'batch-diagnostics', {'groups': groups}) if completed else (
                'read_canvas', 'duration-context', {},
            )
            message = {'role': 'assistant', 'tool_calls': [{
                'id': identity, 'type': 'function', 'function': {'name': name, 'arguments': json.dumps(args)},
            }]}
        return httpx.Response(200, request=request, json={
            'id': 'duration-diagnostics', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
            'choices': [{'index': 0, 'finish_reason': 'tool_calls' if 'tool_calls' in message else 'stop',
                         'message': message}],
        })

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    turn = await send_structure(canvas_client, url, canvas, '更新时长并核对参数')
    assert '2.5 秒' in turn['reply']
    edit, = turn['proposal']['groups'][0]['edits']
    assert (edit['card_id'], edit['after']) == ('integral', '3')
    assert [group['id'] for group in turn['proposal']['groups']] == ['1', '7']
    receipt, = tool_receipts
    assert [(r['group'], r['remaining']) for r in receipt['preview_attempts']] == [(n, 2) for n in range(2, 7)]
    indexed = {(item['group'], item['operation'], item['field']): item['message'] for item in receipt['issues']}
    assert '2.5' in indexed[2, 1, 'change.text']
    for diagnosis in (indexed[2, 1, 'change.text'], indexed[5, 1, 'add_card.card.add_model_card.seconds']):
        assert '正整数秒' in diagnosis and '暂缓' in diagnosis
    assert any(group == 3 and operation == 1 and field.endswith('change.text') for group, operation, field in indexed)
    assert '3.0' in indexed[4, 1, 'change.text']
    assert '至少 4 秒、至多 4 秒' in indexed[4, 1, 'change.text']
    assert '2.5' in indexed[5, 1, 'add_card.card.add_model_card.seconds']
    assert '视频' in indexed[6, 1, 'add_card.card.add_model_card.seconds']
    assert turn['proposal_issues'] == receipt['issues']
    approval = await canvas_client.post(canvas_chat_action_url(url, '/proposals/structure'), json={
        'action': 'approve', 'expected_revision': canvas['revision'], 'group_ids': ['1', '7'],
    })
    assert approval.status_code == 200, approval.text
    written = approval.json()['data']['canvas']['document']
    new_card, = [card for card in written['cards'] if card['id'] not in {c['id'] for c in document['cards']}]
    assert new_card['config']['seconds'] == 3
    assert {card['id']: card['config']['seconds'] for card in written['cards']
            if card['type'] == 'model.video' and card != new_card} == {
        'integral': 3, 'fractional': 8, 'restricted': 4,
    }


@pytest.mark.asyncio
@pytest.mark.usefixtures('assistant_edit_model')
@pytest.mark.parametrize('surface', ['free', 'scene', 'draft'])
@pytest.mark.parametrize('finished', [False, True], ids=['partial', 'stop'])
async def test_large_canvas_proposal_recovers_from_invalid_output(canvas_client, monkeypatch, surface, finished):
    import asyncio
    from uuid import uuid4

    async with canvas_client.canvas_sessions.begin() as db:
        (await db.get(Model, 'canvas-text')).capability_profile = {'tool_calling': False}
    if surface == 'draft':
        canvas_id = str(uuid4())
        draft_path = f'/canvases/drafts/{canvas_id}'
        draft = (await canvas_client.get(draft_path)).json()['data']
        saved = await canvas_client.put(draft_path, json={
            'request_id': 'first-assistant-save', 'expected_revision': 0,
            'start_assistant': True, 'document': draft['document'],
        })
        assert saved.is_success, saved.text
        path = f'/canvases/{canvas_id}'
        canvas = (await canvas_client.get(path)).json()['data']
    elif surface == 'scene':
        from tests.test_generation_canvas_api import seed_scene_canvas
        created = await seed_scene_canvas(canvas_client, '/canvases/p', json={'name': '长提案'})
        assert created.status_code in (200, 201), created.text
        canvas = created.json()['data']
        path = f"/canvases/{canvas['id']}"
    else:
        canvas = (await canvas_client.post('/canvases', json={'name': '长提案'})).json()['data']
        path = f"/canvases/{canvas['id']}"
    url = path + '/assistant' + ('?project_id=p' if surface == 'scene' else '')
    original = httpx.AsyncClient.send
    released, started = asyncio.Event(), asyncio.Event()
    calls = []

    class ProposalStream(httpx.AsyncByteStream):
        def __init__(self, valid):
            self.valid = valid

        async def __aiter__(self):
            changes = [{'kind': 'add_card', 'reference': f'card-{n}',
                        'card': {'kind': 'add_text_card', 'text': f'镜头 {n}'}} for n in range(59)]
            payload = {'reply': '请审批逐镜方案', 'groups': [{'title': '镜头', 'changes': changes if self.valid else []}]}
            for part in ['{', json.dumps(payload)[1:]]:
                chunk = {'id': 'proposal', 'model': 'canvas-text', 'choices': [{
                    'index': 0, 'delta': {'role': 'assistant', 'content': part}, 'finish_reason': None}]}
                yield ('data: ' + json.dumps(chunk) + '\n\n').encode()
                started.set()
                await released.wait()
            if finished or self.valid:
                final = {'id': 'proposal', 'model': 'canvas-text', 'choices': [{
                    'index': 0, 'delta': {}, 'finish_reason': 'stop'}]}
                yield ('data: ' + json.dumps(final) + '\n\n').encode()
            yield b'data: [DONE]\n\n'

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await original(client, request, **kwargs)
        calls.append(json.loads(request.content))
        return httpx.Response(200, request=request, headers={'content-type': 'text/event-stream'},
                              stream=ProposalStream(len(calls) == 2))

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    command = {'text': '按此方案继续', 'request_id': 'large', 'stream_reply': True,
               'context': {'draft': canvas['document'], 'revision': max(canvas['revision'], 0), 'scope': 'canvas'}}
    sending = asyncio.create_task(observe_canvas_turn(canvas_client, url, json=command))
    try:
        await asyncio.wait_for(started.wait(), 3)
        for _ in range(50):
            snapshot = (await read_canvas_chat_snapshot(canvas_client, url)).json()['data']['history']
            progress = snapshot.get('pending_progress') or {}
            assert not snapshot['turns']
            if progress.get('phase') == 'generating_proposal':
                break
            await asyncio.sleep(.02)
        assert progress.get('phase') == 'generating_proposal'
        assert not progress.get('reply')
    finally:
        released.set()
        failed = await sending
    assert failed.receipt.status_code == 202, failed.receipt.text
    if not finished:
        # 已声明 finish_reason 却始终为空时，[DONE] 不足以确认完成。不得用修正请求覆盖未决调用。
        assert failed.event['type'] == 'turn.interrupted'
        assert (await observe_canvas_turn(canvas_client, url, json=command)).detail == failed.detail
        assert len(calls) == 1
        assert not failed.detail.get('proposal')
        duplicate = dict(command, request_id='same-work', text='  按此方案继续  ')
        assert (await observe_canvas_turn(canvas_client, url, json=duplicate)).receipt.status_code == 409
        assert len(calls) == 1
        another = dict(command, request_id='another', text='请另做一版逐镜方案')
        assert (await observe_canvas_turn(canvas_client, url, json=another)).event['type'] == 'turn.completed'
        history = (await read_canvas_chat_snapshot(canvas_client, url)).json()['data']['history']
        assert [(turn['request_id'], turn['text']) for turn in history['turns']] == [
            ('large', '按此方案继续'), ('another', '请另做一版逐镜方案')]
        assert (await observe_canvas_turn(canvas_client, url, json=duplicate)).receipt.status_code == 409
        assert len(calls) == 2
        return
    assert len(calls) == 2 and '上一份提案未通过校验' in str(calls[-1]['messages'][-1]['content'])
    turn = failed.detail
    assert (await observe_canvas_turn(canvas_client, url, json=command)).detail == turn
    assert turn['reply'] == '请审批逐镜方案'
    assert turn['proposal']['state'] == 'pending'
    assert len(turn['proposal']['groups'][0]['edits']) == 59
    suffix = '?project_id=p' if surface == 'scene' else ''
    before = (await canvas_client.get(path + suffix)).json()['data']
    assert before['revision'] == canvas['revision']
    events = await read_canvas_events(canvas_client, path)
    assert any((event['detail'].get('progress') or {}).get('phase') == 'validating_proposal'
               for event in events)
    approved = await canvas_client.post(canvas_chat_action_url(path + suffix, '/proposals/large'), json={
        'action': 'approve', 'expected_revision': before['revision'], 'group_ids': ['1'],
    })
    assert approved.status_code == 200, approved.text
    saved = (await canvas_client.get(path + suffix)).json()['data']
    assert len(saved['document']['cards']) == len(before['document']['cards']) + 59
    changed = dict(command, context=dict(command['context'], revision=saved['revision']))
    assert (await observe_canvas_turn(canvas_client, url, json=changed)).receipt.status_code == 409
    setting = await canvas_client.patch(path + '/assistant/approval' + suffix, json={'approval_mode': 'automatic'})
    assert setting.status_code == 200
    assert (await observe_canvas_turn(canvas_client, url, json=command)).receipt.status_code == 409
    assert len(calls) == 2

@pytest.mark.asyncio
@pytest.mark.usefixtures('assistant_edit_model')
@pytest.mark.parametrize('surface', ['free', 'scene', 'draft', 'free-native'])
@pytest.mark.parametrize('invalid', [False, True])
async def test_batch_merges_references_and_preserves_independent_groups(canvas_client, monkeypatch, surface, invalid):
    from uuid import uuid4
    from tests.test_generation_canvas_api import seed_scene_canvas

    native = surface == 'free-native'
    async with canvas_client.canvas_sessions.begin() as db:
        (await db.get(Model, 'canvas-text')).capability_profile = (
            {'tool_calling': {'declaration': 'supported'}} if native else {'tool_calling': False}
        )
    suffix = '?project_id=p' if surface == 'scene' else ''
    if surface == 'draft':
        draft_url = f'/canvases/drafts/{uuid4()}'
        draft = (await canvas_client.get(draft_url)).json()['data']
        path, canvas = await save_canvas_for_chat(canvas_client, draft_url, draft['document'])
    else:
        created = (await seed_scene_canvas(canvas_client, '/canvases/p', json={'name': '依赖'})
                   if surface == 'scene' else await canvas_client.post('/canvases', json={'name': '依赖'}))
        canvas = created.json()['data']
        path = f"/canvases/{canvas['id']}"
    groups = []
    for index, count in enumerate((7, 5, 7, 7, 7, 4), 1):
        changes = [{'kind': 'add_card', 'reference': f'card-{index}-{n}',
                    'card': {'kind': 'add_text_card', 'text': f'镜头 {index}-{n}'}}
                   for n in range(count)]
        groups.append({'title': f'镜头组 {index}', 'changes': changes})
    groups[1]['changes'][0]['card'] = {'kind': 'add_model_card', 'modality': 'text', 'prompt': '预览'}
    groups[1]['changes'].append({'kind': 'connect_cards', 'source_card': 'card-1-0', 'source_port': 'text',
                                 'target_card': 'card-2-0', 'target_port': 'text'})
    groups[5]['changes'][0]['card'] = {'kind': 'add_model_card', 'modality': 'text', 'prompt': '预览'}
    groups[5]['changes'].append({'kind': 'connect_cards', 'source_card': 'card-6-1',
                                 'source_port': 'image' if invalid else 'text',
                                 'target_card': 'card-6-0', 'target_port': 'text'})
    calls = 0
    original = httpx.AsyncClient.send

    async def respond(client, request, **kwargs):
        nonlocal calls
        if request.url.host != 'example.test':
            return await original(client, request, **kwargs)
        calls += 1
        answer = {'role': 'assistant', 'content': json.dumps({'reply': '建议按镜头推进。', 'groups': groups})}
        if native:
            body = json.loads(request.content)
            schema = next(tool['function']['parameters'] for tool in body['tools']
                          if tool['function']['name'] == 'preview_canvas_changes')
            group_schema = schema['properties']['groups']['items']
            assert set(group_schema['required']) == {'title', 'changes'}
            changes = group_schema['properties']['changes']['items']['oneOf']
            fields = next(item for item in changes if item['properties']['kind'].get('const') == 'edit_field')
            assert set(fields['properties']['change']['required']) == {'card_id', 'target', 'text'}
            assert any(item['properties']['kind'].get('const') == 'connect_cards' for item in changes)
            history = body['messages']
            recent = history[max(i for i, message in enumerate(history) if message['role'] == 'user'):]
            completed = {message['tool_call_id'] for message in recent if message['role'] == 'tool'}
            if 'preview' in completed:
                answer = {'role': 'assistant', 'content': '建议按镜头推进。'}
            else:
                name, identity, args = ('preview_canvas_changes', 'preview', {'groups': groups}) if 'read' in completed else (
                    'read_canvas', 'read', {},
                )
                answer = {'role': 'assistant', 'tool_calls': [{
                    'id': identity, 'type': 'function', 'function': {'name': name, 'arguments': json.dumps(args)},
                }]}
        return httpx.Response(200, request=request, json={
            'id': 'batch', 'object': 'chat.completion', 'created': 1, 'model': 'canvas-text',
            'choices': [{'index': 0, 'finish_reason': 'tool_calls' if 'tool_calls' in answer else 'stop', 'message': answer}],
        })

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    command = {'text': '请按镜头形成修改提案', 'request_id': 'partial',
               'context': {'draft': canvas['document'], 'revision': max(canvas['revision'], 0), 'scope': 'canvas'}}
    url = path + '/assistant' + suffix
    sent = await observe_canvas_turn(canvas_client, url, json=command)
    assert sent.receipt.status_code == 202, sent.receipt.text
    turn = sent.detail
    assert '建议按镜头推进' in turn['reply']
    assert [len(group['edits']) for group in turn['proposal']['groups']] == ([13, 7, 7, 7] if invalid else [13, 7, 7, 7, 5])
    issues = turn.get('proposal_issues')
    if invalid:
        assert [(item['group'], item['operation'], item['source_card'], item['target_card']) for item in issues] == [
            (6, 5, 'card-6-1', 'card-6-0'),
        ]
    else:
        assert not issues
    assert calls == (3 if native else 1)
    history = (await read_canvas_chat_snapshot(canvas_client, url)).json()['data']['history']
    assert history['turns'][0]['proposal_issues'] == issues
    assert (await observe_canvas_turn(canvas_client, url, json=command)).detail == turn
    decision = {'decision_id': 'same-decision', 'action': 'approve', 'expected_revision': canvas['revision'],
                'group_ids': ['1']}
    approval_url = canvas_chat_action_url(path + suffix, '/proposals/partial')
    approved = await canvas_client.post(approval_url, json=decision)
    assert approved.status_code == 200, approved.text
    replay = await canvas_client.post(approval_url, json=decision)
    assert replay.json()['data'] == approved.json()['data']
    saved = (await canvas_client.get(path + suffix)).json()['data']['document']
    assert len(saved['cards']) == len(canvas['document']['cards']) + 12
    assert len(saved['edges']) == len(canvas['document']['edges']) + 1
    assert calls == (3 if native else 1)
    if invalid:
        groups[:] = [
            {'title': '重复操作', 'changes': [groups[0]['changes'][0]]},
            {'title': '修正后的操作', 'changes': [
                {'kind': 'add_card', 'reference': 'fixed', 'card': {'kind': 'add_text_card', 'text': '修正后的新镜头'}},
            ]},
        ]
        state = (await canvas_client.get(path + suffix)).json()['data']
        repair = await observe_canvas_turn(canvas_client, url, json={
            **command, 'request_id': 'repair', 'text': '修正未完成项', 'repairs': 'partial',
            'context': {'draft': state['document'], 'revision': state['revision'], 'scope': 'canvas'},
        })
        assert repair.receipt.status_code == 202, repair.receipt.text
        repaired = repair.detail
        assert repaired['repairs'] == 'partial'
        assert len(repaired['proposal']['groups']) == 1
        assert repaired['proposal']['groups'][0]['edits'][0]['after'] == '修正后的新镜头'
        assert repaired['proposal_issues'][0]['group'] == 1
        assert calls == (6 if native else 2)


@pytest.mark.asyncio
@pytest.mark.usefixtures('assistant_edit_model')
@pytest.mark.parametrize('surface', ['free', 'scene', 'draft', 'free-native'])
async def test_followup_reuses_applied_video_cards(canvas_client, monkeypatch, surface):
    from uuid import uuid4

    async with canvas_client.canvas_sessions.begin() as db:
        (await db.get(Model, 'canvas-text')).capability_profile = (
            {'tool_calling': {'declaration': 'supported'}} if surface == 'free-native' else {'tool_calling': False}
        )
    suffix = '?project_id=p' if surface == 'scene' else ''
    if surface == 'draft':
        draft_url = f'/canvases/drafts/{uuid4()}'
        draft = (await canvas_client.get(draft_url)).json()['data']
        path, canvas = await save_canvas_for_chat(canvas_client, draft_url, draft['document'])
    else:
        created = (await seed_scene_canvas(canvas_client, '/canvases/p', json={'name': '分镜'})
                   if suffix else await canvas_client.post('/canvases', json={'name': '自由'}))
        canvas = created.json()['data']
        path = f"/canvases/{canvas['id']}"
    videos = [{'kind': 'add_card', 'reference': ref, 'card': {
        'kind': 'add_model_card', 'modality': 'video', 'prompt': ref,
    }} for ref in ('A', 'B')]
    changes = videos.copy()
    original = httpx.AsyncClient.send

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await original(client, request, **kwargs)
        groups = [{'title': '分镜', 'changes': changes}]
        answer = {'role': 'assistant', 'content': json.dumps({'reply': '请查看提案', 'groups': groups})}
        if surface == 'free-native':
            history = json.loads(request.content)['messages']
            seen = {m.get('tool_call_id') for m in history if m['role'] == 'tool'}
            if 'preview' in seen:
                answer = {'role': 'assistant', 'content': '请查看提案'}
            else:
                name, identity, args = ('preview_canvas_changes', 'preview', {'groups': groups}) if 'read' in seen else (
                    'read_canvas', 'read', {})
                answer = {'role': 'assistant', 'tool_calls': [{
                    'id': identity, 'type': 'function', 'function': {'name': name, 'arguments': json.dumps(args)},
                }]}
        return httpx.Response(200, request=request, json={
            'id': 'response', 'model': 'canvas-text', 'object': 'chat.completion', 'created': 1,
            'choices': [{'index': 0, 'finish_reason': 'tool_calls' if 'tool_calls' in answer else 'stop', 'message': answer}],
        })

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    for key, message in [('first', '新建两张视频卡'), ('notes', '补说明并连线'), ('copies', '把两张视频卡各复制一份')]:
        response = await observe_canvas_turn(canvas_client, path, json={
            'request_id': key, 'text': message, 'context': {
                'draft': canvas['document'], 'revision': max(0, canvas['revision']), 'scope': 'auto', 'card_ids': []},
        })
        assert response.receipt.status_code == 202, response.receipt.text
        turn = response.detail
        proposal = turn['proposal']
        if key == 'first' and surface == 'free':
            competing = await observe_canvas_turn(canvas_client, path, json={
                'request_id': 'competing', 'text': '新建两张视频卡', 'context': {
                    'draft': canvas['document'], 'revision': canvas['revision'], 'scope': 'auto', 'card_ids': []},
            })
            assert competing.detail['proposal']
        if key == 'notes':
            edits = proposal['groups'][0]['edits']
            assert [e['target']['kind'] for e in edits] == ['add_canvas_card', 'connect_cards', 'connect_cards']
            assert {e['target']['target_card'] for e in edits[1:]} == original_ids
        saved = await canvas_client.post(canvas_chat_action_url(path + suffix, '/proposals/' + key), json={
            'decision_id': key, 'action': 'approve', 'group_ids': ['1'], 'expected_revision': canvas['revision'],
        })
        assert saved.status_code == 200, saved.text
        canvas = (await canvas_client.get(path + suffix)).json()['data']
        ids = {c['id'] for c in canvas['document']['cards'] if c['type'] == 'model.video'}
        if key == 'first':
            original_edits = proposal['groups'][0]['edits']
            original_ids = ids
            if surface == 'free':
                stale = await canvas_client.post(canvas_chat_action_url(path, '/proposals/competing'), json={
                    'action': 'approve', 'group_ids': ['1'], 'expected_revision': canvas['revision']})
                result = stale.json()['data']
                assert result['receipt'] is None
                assert {conflict['current'] for conflict in result['conflicts']} == ids
            assert len(ids) == 2
            changes.extend([{'kind': 'add_card', 'reference': 'notes', 'card': {'kind': 'add_text_card', 'text': '说明'}},
                            *[{'kind': 'connect_cards', 'source_card': 'notes', 'source_port': 'text',
                               'target_card': ref, 'target_port': 'text'} for ref in ('A', 'B')]])
        elif key == 'notes':
            assert ids == original_ids
            assert {(e['source_card'], e['target_card']) for e in canvas['document']['edges']} == {
                (edits[0]['card_id'], card_id) for card_id in original_ids}
            sources = {e['target']['card']['prompt']: e['card_id'] for e in original_edits}
            for card in canvas['document']['cards']:
                if card['id'] == sources['A']:
                    card['config']['seconds'] = 9
            updated = await canvas_client.put(path + suffix, json={
                'request_id': 'manual-duration', 'expected_revision': canvas['revision'], 'document': canvas['document']})
            assert updated.status_code == 200, updated.text
            canvas = (await canvas_client.get(path + suffix)).json()['data']
            changes[:] = [dict(v, copy_of=sources[v['reference']]) for v in videos]
            denied = await observe_canvas_turn(canvas_client, path, json={
                'request_id': 'no-copies', 'text': '只补说明，不要复制视频卡', 'context': {
                    'draft': canvas['document'], 'revision': canvas['revision'], 'scope': 'auto', 'card_ids': []},
            })
            assert denied.receipt.status_code == 202, denied.receipt.text
            assert denied.detail['proposal'] is None
            assert denied.detail['proposal_issues'][0]['candidate_ids'] == [sources['A']]
            if surface == 'free-native':
                changes[:] = videos
        else:
            assert original_ids < ids and len(ids) == 4
            assert [card['config'].get('seconds') for card in canvas['document']['cards']
                    if card['id'] in ids - original_ids].count(9) == 1


@pytest.mark.asyncio
@pytest.mark.usefixtures('assistant_edit_model')
@pytest.mark.parametrize('surface', ['scene', 'free', 'draft', 'free-native'])
async def test_approved_video_inputs_compile_once(canvas_client, monkeypatch, surface):
    from tests.generation_canvas_reference_fixtures import reference_image_sources
    from uuid import uuid4
    from app.models.llm import Provider
    scene = surface == 'scene'
    client = canvas_client
    async with client.canvas_sessions.begin() as db:
        (await db.get(Model, 'canvas-text')).capability_profile = (
            {'tool_calling': {'declaration': 'supported'}} if surface == 'free-native' else {'tool_calling': False})
        db.add(Provider(id='subject-provider', provider_key='vidu', name='vidu', base_url='https://video.test'))
        await db.flush()
        model = await db.get(Model, 'canvas-video')
        model.name, model.provider_id = 'viduq2-pro', 'subject-provider'
    created = (await seed_scene_canvas(client, '/canvases/p', json={'name': '镜头'})
               if scene else await client.get(f'/canvases/drafts/{uuid4()}') if surface == 'draft'
               else await client.post('/canvases', json={'name': '镜头'}))
    canvas = created.json()['data']
    path = f"/canvases/{canvas['id']}"
    query = '?project_id=p' if scene else ''
    uploaded = await client.post('/files/upload', data={'usage_kind': 'canvas_upload', 'source_ref': canvas['id'],
                                 **({'project_id': 'p'} if scene else {})}, files={'file': ('face.png', b'image', 'image/png')})
    assert uploaded.status_code == 201, uploaded.text
    file_id = uploaded.json()['data']['id']
    document = canvas['document']
    document['cards'] = [
        {'type': 'content.text', 'id': 'desc', 'text': '雨夜推镜'},
        {'type': 'reference.character', 'id': 'face', 'name': '小雪', 'image_binding': {'file_id': file_id}},
        *[{'type': 'model.video', 'id': card, 'model_id': 'canvas-video', 'config': {'ratio': '16:9', 'seconds': 5}, 'prompt': {'segments': [
            {'kind': 'text', 'id': 'body', 'text': '雨夜推镜'}]}} for card in ('direct', 'referenced')],
    ]
    reference_image_sources(document)
    if surface == 'draft':
        path, _ = await save_canvas_for_chat(client, path.replace('/canvases/', '/canvases/drafts/'), document)
    else:
        saved = await client.put(path + query, json={'request_id': 'setup', 'expected_revision': 0, 'document': document})
        assert saved.status_code == 200, saved.text
    changes = [{'kind': 'use_video_text', 'source_card': 'desc', 'target_card': 'referenced'},
               *[{'kind': 'use_video_character', 'source_card': 'face', 'target_card': card, 'subject_name': '小雪'}
                 for card in ('direct', 'referenced')]]
    original = httpx.AsyncClient.send

    async def respond(self, request, **kwargs):
        if request.url.host != 'example.test':
            return await original(self, request, **kwargs)
        groups = [{'title': '采用镜头输入', 'changes': changes}]
        answer = {'role': 'assistant', 'content': json.dumps({'reply': '请审批', 'groups': groups})}
        if surface == 'free-native':
            history = json.loads(request.content)['messages']
            seen = {m.get('tool_call_id') for m in history if m['role'] == 'tool'}
            if 'preview' in seen:
                answer = {'role': 'assistant', 'content': '已核对生成输入。'}
            else:
                name, identity, args = ('preview_canvas_changes', 'preview', {'groups': groups}) if 'read' in seen else (
                    'read_canvas', 'read', {})
                answer = {'role': 'assistant', 'tool_calls': [{
                    'id': identity, 'type': 'function', 'function': {'name': name, 'arguments': json.dumps(args)},
                }]}
        return httpx.Response(200, request=request, json={'id': 'reply', 'object': 'chat.completion',
            'created': 1, 'model': 'canvas-text', 'choices': [{'index': 0,
            'finish_reason': 'tool_calls' if 'tool_calls' in answer else 'stop', 'message': answer}]})

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    for key in ('apply', 'repeat'):
        state = (await client.get(path + query)).json()['data']
        turn = (await observe_canvas_turn(client, path, json={'text': '采用描述和角色图', 'request_id': key,
            'context': {'scope': 'canvas', 'draft': state['document'], 'revision': state['revision']}})).detail
        if key == 'repeat':
            assert not turn['proposal'] and not turn.get('proposal_issues'), turn
            break
        assert turn['proposal'], turn.get('proposal_issues')
        edits = turn['proposal']['groups'][0]['edits']
        assert edits[-1]['target']['file_id'] == file_id
        assert edits[-1]['after'].count('雨夜推镜') == 1
        result = await client.post(canvas_chat_action_url(path + query, '/proposals/apply'), json={
            'action': 'approve', 'expected_revision': state['revision'], 'group_ids': ['1']})
        assert result.json()['data']['receipt'], result.text
    for card_id, count in [('direct', 1), ('referenced', 2)]:
        compiled = (await client.get(path + '/cards/' + card_id + '/compile' + query)).json()['data']
        assert compiled['can_run'], compiled['diagnostics']
        assert compiled['text'].count('雨夜推镜') == 1
        assert compiled['video_media']['subjects'][0]['name'] == '小雪'
        assert [m['file_id'] for m in compiled['video_media']['subjects'][0]['media']] == [file_id]
        video = next(c for c in state['document']['cards'] if c['id'] == card_id)
        assert len(video['input_bindings']) == count

    next(c for c in state['document']['cards'] if c['id'] == 'desc')['text'] = '晨光拉远'
    updated = await client.put(path + query, json={'request_id': 'update-description', 'expected_revision': state['revision'],
                                                   'document': state['document']})
    assert updated.status_code == 200, updated.text
    for card_id, expected in [('direct', '雨夜推镜'), ('referenced', '晨光拉远')]:
        compiled = (await client.get(path + '/cards/' + card_id + '/compile' + query)).json()['data']
        assert compiled['text'].count(expected) == 1

    changes[:] = [{'kind': 'use_video_text', 'source_card': 'desc', 'target_card': 'direct', 'replace_segment_id': 'body'}]
    state = (await client.get(path + query)).json()['data']
    async def preview(request_id):
        response = await observe_canvas_turn(client, path, json={'text': '采用输入', 'request_id': request_id,
            'context': {'scope': 'canvas', 'draft': state['document'], 'revision': state['revision']}})
        assert response.receipt.status_code == 202, response.receipt.text
        return response.detail

    different = await preview('different')
    assert not different['proposal'] and '片段' in different['proposal_issues'][0]['message']
    changes[0].pop('replace_segment_id')
    pending = await preview('pending')
    assert pending['proposal']
    next(c for c in state['document']['cards'] if c['id'] == 'desc')['text'] = '用户重新编辑'
    saved = await client.put(path + query, json={'request_id': 'change-before-approval',
        'expected_revision': state['revision'], 'document': state['document']})
    assert saved.status_code == 200, saved.text
    conflict = (await client.post(canvas_chat_action_url(path + query, '/proposals/pending'), json={
        'action': 'approve', 'expected_revision': state['revision'], 'group_ids': ['1']})).json()['data']
    assert conflict['conflicts'] and not conflict['receipt']

@pytest.mark.asyncio
@pytest.mark.usefixtures('assistant_edit_model')
@pytest.mark.parametrize(('answer', 'change_target'), [
    ('保留并结束', False), ('否', False), ('无法确认', False), ('拒答', False), ('放弃可选项', False),
    ('改为 3 秒', False), ('暂缓这一项', False), ('改为 3 秒', True), ('改为 3 秒', 'target_model'), ('暂缓这一项', 'capability'), ('暂缓这一项', 'deleted'),
])
async def test_parameter_question_preserves_design_and_independent_preview(canvas_client, monkeypatch, answer, change_target):
    from app.models.llm import Provider
    from tests.chat_events import canvas_chat_url, wait_for_chat_event

    if change_target in ('capability', 'deleted', 'target_model'):
        async with canvas_client.canvas_sessions.begin() as db:
            db.add(Provider(id='choice-provider', provider_key='vidu', name='vidu', api_key='test', base_url='https://video.test'))
            await db.flush()
            db.add(Model(id='choice-video', name='viduq2', category='video', provider_id='choice-provider'))
    created = (await canvas_client.post('/canvases', json={'name': '时长取舍'})).json()['data']
    path = f"/canvases/{created['id']}"
    document = {**created['document'], 'cards': [
        {'id': 'shot', 'type': 'model.video', 'config': {'seconds': 8}},
        {'id': 'notes', 'type': 'content.text', 'text': '初稿'},
    ]}
    if change_target == 'target_model':
        document['cards'][0]['model_id'] = 'choice-video'
    if change_target in ('capability', 'deleted'):
        document['cards'].append(
            {'id': 'other', 'type': 'model.video', 'model_id': 'choice-video', 'config': {'ratio': '16:9', 'seconds': 5}})
    saved = await canvas_client.put(path, json={
        'request_id': 'seed-choice', 'expected_revision': created['revision'], 'document': document,
    })
    assert saved.is_success, saved.text
    canvas = (await canvas_client.get(path)).json()['data']
    design = '用 2.5 秒留出半拍，再切到近景。'
    options = ['改为 3 秒', '暂缓这一项']
    sends = []
    tool_send = httpx.AsyncClient.send

    def edit_group(title, card, field, value):
        return {'title': title, 'changes': [{'kind': 'edit_field', 'change': {
            'card_id': card, 'target': {'kind': field}, 'text': value,
        }}]}

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await tool_send(client, request, **kwargs)
        payload = json.loads(request.content)
        received = {m['tool_call_id']: m['content'] for m in payload['messages'] if m['role'] == 'tool'}
        call = None
        content = None
        sends.append(received)
        if not received:
            call = ('read', 'read_canvas', {})
        elif 'original-preview' not in received:
            call = ('original-preview', 'preview_canvas_changes', {'groups': [
                edit_group('镜头时长', 'shot', 'video_duration', '2.5'),
                edit_group('说明', 'notes', 'card_text', '确认构图'),
                *([edit_group('另一镜', 'other', 'video_duration', '6')] if change_target in ('capability', 'deleted') else []),
            ]})
            content = design
        elif 'parameter' not in received or (not change_target and 'repeat' not in received):
            call = ('repeat' if 'parameter' in received else 'parameter', 'ask_canvas_question', {'question': '保留设计值或改为 3 秒？', 'options': options})
        elif received['parameter'] == options[0] and 'updated-preview' not in received:
            call = ('updated-preview', 'preview_canvas_changes', {
                'groups': [edit_group('镜头时长', 'shot', 'video_duration', '3')],
            })
        else:
            content = received.get('repeat', received['parameter'])
        message = {'role': 'assistant', 'content': content}
        if call:
            message['tool_calls'] = [{'id': call[0], 'type': 'function',
                                      'function': {'name': call[1], 'arguments': json.dumps(call[2])}}]
        return httpx.Response(200, request=request, json={'id': 'parameter-choice', 'object': 'chat.completion',
            'created': 1, 'model': payload['model'], 'choices': [{'index': 0, 'message': message,
            'finish_reason': 'tool_calls' if call else 'stop'}]})

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    observed = await observe_canvas_turn(canvas_client, path, json={
        'request_id': 'choose-duration', 'text': '提出时长和构图修改', 'context': {
            'draft': canvas['document'], 'revision': canvas['revision'], 'scope': 'canvas',
        },
    })
    assert observed.receipt.status_code == 202, observed.receipt.text
    assert observed.event['type'] == 'question.asked'
    assert design in observed.detail['reply']
    history = (await read_canvas_chat_snapshot(canvas_client, path)).json()['data']['history']
    assert design in history['pending_progress']['reply']
    question = history['pending_question']
    assert question['options'] == options
    expected_groups = ['说明', '另一镜'] if change_target in ('capability', 'deleted') else ['说明']
    assert [group['title'] for group in question['preview']['proposal']['groups']] == expected_groups
    current_document = canvas['document']
    if change_target in ('capability', 'deleted', 'target_model'):
        async with canvas_client.canvas_sessions.begin() as db:
            model = await db.get(Model, 'choice-video')
            if change_target == 'deleted':
                await db.delete(model)
            else:
                model.name = 'vidu2.0'
    elif change_target:
        current_document = {**current_document, 'cards': [
            {**card, 'config': {**card['config'], 'seconds': 7}} if card['id'] == 'shot' else card
            for card in current_document['cards']
        ]}
        changed = await canvas_client.put(path, json={
            'request_id': 'concurrent-duration', 'expected_revision': canvas['revision'], 'document': current_document,
        })
        assert changed.is_success, changed.text
        current_document = (await canvas_client.get(path)).json()['data']['document']
    count = len(sends)
    session = canvas_chat_url(path)
    accepted = await canvas_client.post(session + '/turns/choose-duration/answer',
                                       json={'question_id': question['id'], 'answer': answer})
    assert accepted.status_code == 202, accepted.text
    completed = await wait_for_chat_event(canvas_client, session, 'choose-duration', 'turn.completed', 'question.asked',
                                          after=accepted.json()['data']['cursor'])
    assert completed['type'] == 'turn.completed'
    result = completed['detail']
    if answer == '保留并结束':
        assert len(sends) == count
        assert design in result['reply']
        assert result['preview'] == question['preview']
        assert result['proposal_issues']
        assert not result.get('proposal')
        assert (await canvas_client.get(path)).json()['data']['document'] == current_document
        return
    if change_target is True or change_target == 'target_model':
        assert len(sends) == count
        assert '原答复未采用' in result['reply']
    if not change_target:
        assert answer in result['reply']
    assert design in result['reply']
    group_titles = {group['title'] for group in result['proposal']['groups']}
    assert group_titles == ({'说明', '镜头时长'} if answer == options[0] and not change_target else {'说明'})
    if change_target:
        assert any('已变化' in issue['message'] for issue in result['proposal_issues'])
    assert (await canvas_client.get(path)).json()['data']['document'] == current_document


@pytest.mark.asyncio
@pytest.mark.usefixtures('assistant_edit_model')
@pytest.mark.parametrize('scenario,used,pause', [
    ('linked', 3, False), ('cycle', 3, False), ('repeat', 2, False), ('repeat', 2, True), ('malformed', 3, False),
    ('cycle', 3, True), ('regression', 3, True), ('repeat', 2, 'successor'),
])
async def test_failed_preview_attempts_are_bounded_and_preserve_other_groups(
    canvas_client, monkeypatch, scenario, used, pause,
):
    from tests.chat_events import canvas_chat_url, wait_for_chat_event

    canvas = (await canvas_client.post('/canvases', json={'name': '预演重试'})).json()['data']
    url = f"/canvases/{canvas['id']}/assistant"
    regression = scenario == 'regression'
    repeated = scenario == 'repeat'
    malformed_target = scenario == 'malformed' or regression
    design = '节奏由慢转快。'
    responses = {}
    original = httpx.AsyncClient.send

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await original(client, request, **kwargs)
        payload = json.loads(request.content)
        receipts = {m['tool_call_id']: m['content'] for m in payload['messages'] if m['role'] == 'tool'}
        responses.update({key: json.loads(value) for key, value in receipts.items() if key.startswith('attempt-')})
        answer = {'role': 'assistant', 'content': '请核对可用结果。'}
        call = None
        index = len(responses)
        if not receipts:
            call = ('read', 'read_canvas', {})
        elif pause == 'successor' and index == used and 'attempt-1' in receipts:
            call = ('preview-choice', 'ask_canvas_question', {'question': '继续其他设计吗？', 'continue_for': 'preview',
                    'preview_scope': responses['attempt-1']['preview_attempts'][0]['scope']})
        elif pause is True and index == 1 and 'preview-choice' not in receipts:
            call = ('preview-choice', 'ask_canvas_question', {'question': '要继续尝试预演吗？', 'options': ['继续']})
        elif index < used or (index == used and (scenario != 'linked' or retrying)):
            bad = {'title': f'问题重试 {index}', 'changes': [{'kind': 'edit_field', 'change': {
                'card_id': 'missing', 'target': {'kind': 'card_text'},
                'text': '尝试' if repeated else f'尝试 {index % 2}',
            }}]}
            if repeated and not pause:
                bad['changes'].insert(index % 2, {
                    'kind': 'add_card', 'reference': 'second', 'card': {'kind': 'add_text_card', 'text': '结尾'},
                })
            if regression and index:
                bad['changes'].append({'kind': 'add_card', 'reference': 'note',
                                       'card': {'kind': 'add_text_card', 'text': '近景'}})
            if malformed_target:
                bad['changes'][0]['change']['target']['unexpected'] = index
            groups = [bad]
            if index == 0:
                groups.insert(0, {'title': '镜头备注', 'changes': [{'kind': 'add_card', 'reference': 'note',
                               'card': {'kind': 'add_text_card', 'text': '远景留白'}}]})
            call = (f'attempt-{index}', 'preview_canvas_changes', {'groups': groups})
        if call:
            answer = {'role': 'assistant', 'content': design if call[0] == 'attempt-0' else None, 'tool_calls': [{
                'id': call[0], 'type': 'function', 'function': {'name': call[1], 'arguments': json.dumps(call[2])},
            }]}
        return httpx.Response(200, request=request, json={'id': 'budget-preview', 'object': 'chat.completion',
            'created': 1, 'model': payload['model'], 'choices': [{'index': 0, 'message': answer,
            'finish_reason': 'tool_calls' if call else 'stop'}]})

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    retrying = False
    command = {
        'request_id': 'preview-budget', 'text': '把这套镜头设计写入画布', 'context': {
            'draft': canvas['document'], 'revision': canvas['revision'], 'scope': 'canvas',
        },
    }
    outcome = await observe_canvas_turn(canvas_client, url, json=command)
    assert outcome.receipt.status_code == 202, outcome.receipt.text
    exchange = outcome.detail
    if pause:
        assert outcome.event['type'] == 'question.asked'
        path = url.removesuffix('/assistant')
        refreshed = (await read_canvas_chat_snapshot(canvas_client, path)).json()['data']['history']
        question = refreshed['pending_question']
        session = canvas_chat_url(path)
        reply = {'question_id': question['id'], 'answer': '继续'}
        if pause == 'successor':
            assert question['continuation'] == 'new_turn'
            reply['continuation'] = 'continue'
        admitted = await canvas_client.post(session + '/turns/preview-budget/answer', json=reply)
        assert admitted.status_code == 202, admitted.text
        completed = await wait_for_chat_event(canvas_client, session, admitted.json()['data']['turn_id'], 'turn.completed',
                                              after=admitted.json()['data']['cursor'])
        exchange = completed['detail']
    first_attempt = responses['attempt-0']['preview_attempts'][-1]
    assert {key: value for key, value in first_attempt.items() if key != 'scope'} == {
        'group': 2, 'limit': 3, 'used': 1, 'remaining': 2, 'reason': None,
    }
    if regression:
        revised = responses['attempt-1']
        assert '回退' in revised['issues'][0]['message']
        assert '镜头备注' in revised['issues'][0]['message']
        assert not revised['proposal']
        return
    last = responses[f'attempt-{used - 1}']['issues'][0]['message']
    assert f'已预演 {used} 次' in last
    if not repeated and not malformed_target:
        assert '无效候选间往返' in last
    assert f'自动修正 {used - 1} 次' in last
    assert exchange['proposal_issues'][0]['message'] == last
    if scenario == 'linked':
        retrying = True
        linked = dict(command, request_id='linked', retry={'mode': 'linked', 'source_request_id': command['request_id']})
        successor = await observe_canvas_turn(canvas_client, url, json=linked)
        assert successor.detail['operation']['id'] == exchange['operation']['id']
    stopped = responses[f'attempt-{used}']['preview_attempts'][0]
    assert stopped['scope'] == first_attempt['scope']
    assert {key: value for key, value in stopped.items() if key != 'scope'} == {'group': 1, 'limit': 3, 'used': used, 'remaining': 0,
                       'reason': 'unchanged' if repeated else 'limit_reached'}
    if pause == 'successor':
        return
    assert design in exchange['reply']
    assert [group['title'] for group in exchange['proposal']['groups']] == ['镜头备注']


@pytest.mark.asyncio
@pytest.mark.usefixtures('assistant_edit_model')
@pytest.mark.parametrize('repeated,attempts,limit', [(True, 2, 12), (False, 3, 12), (False, 2, 1)])
async def test_text_preview_repair_receives_the_remaining_attempts(canvas_client, monkeypatch, repeated, attempts, limit):
    monkeypatch.setitem(OPERATION_LIMITS, 'corrections', limit)
    async with canvas_client.canvas_sessions.begin() as db:
        model = await db.get(Model, 'canvas-text')
        model.capability_profile = {'tool_calling': {'declaration': 'unsupported'}}
    canvas = (await canvas_client.post('/canvases', json={'name': '文本预演预算'})).json()['data']
    design = '以俯拍展示街道和人物的关系。'
    requests = []
    original = httpx.AsyncClient.send

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await original(client, request, **kwargs)
        body = json.loads(request.content)
        assert not body.get('tools')
        requests.append(body['messages'])
        index = len(requests)
        groups = [{'title': '镜头说明', 'changes': [{'kind': 'edit_field', 'change': {
            'card_id': 'missing', 'target': {'kind': 'card_text'}, 'text': '俯拍' if repeated else f'俯拍 {index}',
        }}]}]
        content = json.dumps({'reply': design if index == 1 else '', 'groups': groups}, ensure_ascii=False)
        return httpx.Response(200, request=request, json={
            'id': f'text-preview-{index}', 'object': 'chat.completion', 'created': 1, 'model': body['model'],
            'choices': [{'index': 0, 'finish_reason': 'stop', 'message': {'role': 'assistant', 'content': content}}],
        })

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    exchange = await send_structure(canvas_client, f"/canvases/{canvas['id']}", canvas, '把镜头设计写入画布')
    assert len(requests) == attempts
    for used, messages in enumerate(requests[1:], start=1):
        feedback = json.loads(messages[-1]['content'].split('工具回执：', 1)[1])
        assert [{key: value for key, value in item.items() if key != 'scope'}
                for item in feedback['preview_attempts']] == [
            {'group': 1, 'limit': 3, 'used': used, 'remaining': 3 - used, 'reason': None},
        ]
    assert design in exchange['reply']
    assert exchange['proposal'] is None
    assert exchange['proposal_issues']


@pytest.mark.asyncio
@pytest.mark.usefixtures('assistant_edit_model')
@pytest.mark.parametrize('name', ['preview_canvas_structure', 'preview_canvas_layout'])
async def test_secondary_preview_reports_exhausted_attempts(canvas_client, monkeypatch, name):
    canvas = (await canvas_client.post('/canvases', json={'name': '预演预算'})).json()['data']
    target = f"/canvases/{canvas['id']}"
    draft = {**canvas['document'], 'cards': [{'id': 'some-position', 'type': 'content.text', 'text': '备注'}]}
    saved = await canvas_client.put(target, json={
        'request_id': 'seed', 'expected_revision': canvas['revision'], 'document': draft,
    })
    assert saved.status_code == 200, saved.text
    canvas = (await canvas_client.get(target)).json()['data']
    url = target + '/assistant'
    original = httpx.AsyncClient.send
    receipts = {}

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await original(client, request, **kwargs)
        payload = json.loads(request.content)
        tools = {m['tool_call_id']: m['content'] for m in payload['messages'] if m['role'] == 'tool'}
        receipts.update({key: json.loads(value) for key, value in tools.items() if key.startswith('invalid-')})
        index = len(receipts)
        if not tools:
            call = ('read', 'read_canvas', {})
        elif index < 3:
            args = ({'card_ids': ['unknown'], 'group_name': '不可用'} if name.endswith('layout') else
                    {'change': {'kind': 'adopt_first_frame', 'card_id': 'unknown', 'file_id': 'unknown'}})
            call = (f'invalid-{index}', name, args)
        else:
            call = None
        reply = {'role': 'assistant', 'content': '设计正文已经交付。'}
        if call:
            reply = {'role': 'assistant', 'tool_calls': [{
                'id': call[0], 'type': 'function', 'function': {'name': call[1], 'arguments': json.dumps(call[2])},
            }]}
        return httpx.Response(200, request=request, json={'id': 'special-preview', 'object': 'chat.completion',
            'created': 1, 'model': payload['model'], 'choices': [{'index': 0, 'message': reply,
            'finish_reason': 'tool_calls' if call else 'stop'}]})

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    result = await observe_canvas_turn(canvas_client, url, json={
        'request_id': 'special-budget', 'text': '把画布上的方案整理并写入画布', 'context': {
            'draft': canvas['document'], 'revision': canvas['revision'], 'scope': 'canvas',
            'layout_positions': {'some-position': {'x': 1, 'y': 1}},
        },
    })
    assert result.detail['reply'].startswith('设计正文已经交付。')
    assert [receipts[f'invalid-{index}']['preview_attempts'][0]['remaining'] for index in range(3)] == [2, 0, 0]


@pytest.mark.asyncio
@pytest.mark.usefixtures('assistant_edit_model')
@pytest.mark.parametrize(('options', 'cuts', 'expected'), [
    ([6], True, [6]), ([], False, []), ([], True, []), ([5, 10, 15], False, [15]), ([5], False, [5, 5, 5]),
    ([2, 6, 7], True, [6, 2, 7]), ([2, 5, 6, 7], True, [6]), (list(range(1, 16)), True, [6, 2, 7]),
])
async def test_saved_video_cards_follow_timing_plan(canvas_client, monkeypatch, options, cuts, expected):
    from app.models.llm import ModelSettings, Provider
    from tests.storyboard_timing_fixture import ACTIONS, CONTINUOUS, CUTS, SCRIPT

    async with canvas_client.canvas_sessions.begin() as db:
        db.add(Provider(id='timing-provider', provider_key='vidu', name='timing', api_key='key', base_url='https://video.test'))
        await db.flush()
        db.add(Model(id='timing-model', name='viduq3-pro', provider_id='timing-provider', category='video',
                     capability_profile={'video_modes': {'text_to_video': {'duration_by_resolution': {'720p': options}}}}))
        await db.flush()
        (await db.get(ModelSettings, 1)).default_video_model_id = 'timing-model' if options else None
    canvas = (await canvas_client.post('/canvases', json={'name': '连续表演'})).json()['data']
    url = f"/canvases/{canvas['id']}"
    if options == [5]:
        seeded = {**canvas['document'], 'cards': [{'id': 'script', 'type': 'content.text', 'text': SCRIPT}]}
        saved = await canvas_client.put(url, json={'request_id': 'seed-script', 'expected_revision': canvas['revision'],
                                                  'document': seeded})
        assert saved.is_success
        canvas = (await canvas_client.get(url)).json()['data']
    completions = []
    original = httpx.AsyncClient.send

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await original(client, request, **kwargs)
        body = json.loads(request.content)
        system = body['messages'][0]['content']
        timing = json.loads(system.split('视频时长规划依据：', 1)[1].splitlines()[0])
        users = [message['content'] for message in body['messages'] if message['role'] == 'user']
        updating = '主动更新' in str(users[-1])
        model = next(iter(timing['existing_cards'].values())) if updating else timing['new_card_model']
        allowed = timing['models'][model]['video_modes']['text_to_video']['duration_by_resolution']['720p'] if model else []
        # Simulate a supplier proposing concrete timing even without an available model.
        cut_requested = any(CUTS in str(item['content']) for item in body['messages'])
        seconds = [6, 2, 7] if cut_requested else [15] if 15 in allowed else [5, 5, 5]
        groups = [{'title': '门边表演', 'changes': [
            {'kind': 'add_card', 'reference': f'part-{i}',
             'display_title': f'S{i + 1 if cut_requested else 1:02d} · 第 {1 if cut_requested else i + 1} 段',
             'card': {'kind': 'add_model_card', 'modality': 'video',
             'seconds': value, 'prompt': SCRIPT if len(seconds) == 1 else ACTIONS[i]}}
            for i, value in enumerate(seconds)]}]
        if not updating and seconds == [15]:
            # Real model named the shot card but omitted the enclosing approval title.
            groups[0].pop('title')
        receipts = {item.get('tool_call_id') for item in body['messages']}
        message = {'role': 'assistant', 'content': '按上述镜头建卡。'}
        if updating:
            groups = [{'title': '调整本卡时长', 'changes': [{'kind': 'edit_field', 'change': {
                'card_id': next(iter(timing['existing_cards'])), 'target': {'kind': 'video_duration'}, 'text': str(max(allowed)),
            }}]}]
        planning = '先给出分镜方案' in str(users[-1])
        if planning:
            message['content'] = '分镜方案：' + '、'.join(f'{value} 秒' for value in seconds)
        if not updating and '逐卡核对' in str(users[-1]) and not body.get('tools'):
            completions.append(body)
            message['content'] = json.dumps({'segments': [
                {'title': op['display_title'], 'prompt': op['card']['prompt'], 'seconds': op['card']['seconds'], **({'reference': 'part-0'} if cut_requested and op['reference'] == 'part-0' else {})}
                for op in groups[0]['changes'] if allowed not in ([6], [2, 6, 7], [2, 5, 6, 7]) or op['reference'] != 'part-0']}, ensure_ascii=False)
        elif not updating and allowed == [5] and 'read' in receipts:
            message['content'] = '我将建立三张视频卡，每段 5 秒。'
        elif not planning and 'preview' not in receipts:
            if cut_requested and allowed and not updating:
                groups[0]['changes'] = groups[0]['changes'][:1]
                if allowed not in ([6], [2, 6, 7], [2, 5, 6, 7]):
                    groups[0]['changes'][0]['card'].pop('seconds')
            key, name, args = ('preview', 'preview_canvas_changes', {'groups': groups}) if 'read' in receipts or seconds == [15] else (
                'read', 'read_canvas', {})
            message.update(tool_calls=[{'id': key, 'type': 'function', 'function': {
                'name': name, 'arguments': json.dumps(args)}}])
        return httpx.Response(200, request=request, json={'id': 'response', 'object': 'chat.completion',
            'model': body['model'], 'choices': [{'index': 0, 'message': message,
            'finish_reason': 'tool_calls' if 'tool_calls' in message else 'stop'}]})

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    plan = await send_structure(canvas_client, url, canvas, SCRIPT + (CUTS if cuts else CONTINUOUS) + '先给出分镜方案', request_id='plan')
    assert plan['proposal'] is None and all(f'{sec} 秒' in plan['reply'] for sec in expected)
    command = SCRIPT + CUTS + '请直接拆分镜并创建视频卡' if cuts and not options else (
        '请按方案创建视频卡' if options == [5] else '按此方案继续')
    if options == [2, 5, 6, 7]:
        command = '请新建两张视频卡'
    assert not completions
    exchange = await send_structure(canvas_client, url, canvas, command)
    assert len(completions) == int(bool(expected) and expected != [15])
    if options == [6]:
        assert exchange['proposal_issues']
        assert 'S01' in str(exchange['proposal'])
        assert 'S02' not in str(exchange['proposal'])
        assert '按上述镜头建卡。' in exchange['reply']
        assert '缩小范围' in exchange['reply']
        assert (await canvas_client.get(url)).json()['data']['document'] == canvas['document']
        return
    if options == [2, 5, 6, 7]:
        assert '补全参数' in exchange['reply']
        assert '尚缺 1 张视频卡' in exchange['reply']
        assert len(exchange['proposal']['groups']) == 1
        assert 'S02' not in str(exchange['proposal'])
        return
    assert (await canvas_client.get(url)).json()['data']['document'] == canvas['document']
    if options == [5]:
        assert SCRIPT in str(completions[0]['messages'][-3:])
    if not options:
        assert not exchange['proposal']
        assert '视频模型不可用' in str(exchange['proposal_issues'])
        assert not (await canvas_client.get(url)).json()['data']['document']['cards']
        return
    response = await approve_structure(canvas_client, url, canvas, exchange['proposal'])
    assert response.is_success, response.text
    document = (await canvas_client.get(url)).json()['data']['document']
    cards = [card for card in document['cards'] if card['type'] == 'model.video']
    assert [document['display_titles']['card:' + card['id']] for card in cards] == [
        f'S{i + 1 if cuts else 1:02d} · 第 {1 if cuts else i + 1} 段' for i in range(len(expected))]
    assert ''.join(card['prompt']['segments'][0]['text'] for card in cards) == SCRIPT
    assert [card['config']['seconds'] for card in cards] == expected
    assert all(card['model_id'] == 'timing-model' for card in cards)

    if expected == [15]:
        async with canvas_client.canvas_sessions.begin() as db:
            db.add(Model(id='five-only', name='viduq3-pro-fast-test', provider_id='timing-provider', category='video',
                         capability_profile={'video_modes': {'text_to_video': {'duration_by_resolution': {'720p': [5]}}}}))
        saved = (await canvas_client.get(url)).json()['data']
        saved['document']['cards'][0]['model_id'] = 'five-only'
        change = await canvas_client.put(url, json={'request_id': 'switch', 'expected_revision': saved['revision'],
                                                     'document': saved['document']})
        assert change.is_success, change.text
        switched = (await canvas_client.get(url)).json()['data']
        assert switched['document']['cards'][0]['config']['seconds'] == 15
        update = await send_structure(canvas_client, url, switched, '主动更新这张视频卡的时长', request_id='update')
        accepted = await canvas_client.post(canvas_chat_action_url(url, '/proposals/update'), json={
            'action': 'approve', 'expected_revision': switched['revision'], 'group_ids': [update['proposal']['groups'][0]['id']],
        })
        assert accepted.is_success, accepted.text
        revised = (await canvas_client.get(url)).json()['data']['document']['cards'][0]
        assert revised['model_id'] == 'five-only' and revised['config']['seconds'] == 5


@pytest.mark.asyncio
@pytest.mark.usefixtures('assistant_edit_model')
@pytest.mark.parametrize('connect', [False, True])
async def test_automatic_ordinary_structure(canvas_client, monkeypatch, connect):
    canvas = (await canvas_client.post('/canvases', json={'name': '普通编辑'})).json()['data']
    url = f"/canvases/{canvas['id']}"
    document = {**canvas['document'], 'cards': [
        {'id': 'notes', 'type': 'content.text', 'text': '参考正文'}, {'id': 'target', 'type': 'model.text'},
    ]}
    saved = await canvas_client.put(url, json={
        'request_id': 'setup', 'expected_revision': canvas['revision'], 'document': document,
    })
    assert saved.status_code == 200
    canvas = (await canvas_client.get(url)).json()['data']
    reviews = []
    change = ({'kind': 'connect_cards', 'source_card': 'notes', 'source_port': 'text',
               'target_card': 'target', 'target_port': 'text'} if connect else {'kind': 'add_text_card', 'text': '雨夜'})
    text = '把 notes 连到 target' if connect else '新建一张文本卡，正文为雨夜'
    mock_structure_reply(monkeypatch, change, reviews)
    assert (await canvas_client.patch(url + '/assistant/approval', json={'approval_mode': 'automatic'})).is_success
    exchange = await send_structure(canvas_client, url, canvas, text)
    assert exchange['automatic_approval'], exchange
    assert (await canvas_client.get(url)).json()['data']['document'] == canvas['document']
    result = await canvas_client.post(canvas_chat_action_url(url, '/proposals/structure'), json={
        'action': 'approve', 'approval_mode': 'automatic', 'expected_revision': canvas['revision'],
        'group_ids': [exchange['proposal']['groups'][0]['id']],
    })
    assert result.status_code == 200, result.text
    assert result.json()['data']['automatic_review']['status'] == 'approved'
    review, = reviews
    assert review['user_request'] == text and review['evidence']['diff']['differences']
    current = (await canvas_client.get(url)).json()['data']['document']
    if connect:
        edge, = current['edges']
        assert (edge['source_card'], edge['target_card']) == ('notes', 'target')
    else:
        assert current['cards'][-1]['text'] == '雨夜'


@pytest.mark.asyncio
@pytest.mark.usefixtures('assistant_edit_model')
async def test_one_card_request_cannot_sign_two_independent_additions(canvas_client, monkeypatch):
    canvas = (await canvas_client.post('/canvases', json={'name': '明确数量'})).json()['data']
    url = f"/canvases/{canvas['id']}"
    reviews = []
    mock_structure_reply(monkeypatch, [
        {'title': key, 'changes': [{'kind': 'add_card', 'reference': key,
                                    'card': {'kind': 'add_text_card', 'text': '雨夜'}}]}
        for key in ('first', 'second')
    ], reviews)
    assert (await canvas_client.patch(url + '/assistant/approval', json={'approval_mode': 'automatic'})).is_success
    exchange = await send_structure(canvas_client, url, canvas, '新建一张文本卡，正文为雨夜')
    assert len(exchange['proposal']['groups']) == 2
    assert not exchange['automatic_approval']
    denied = await canvas_client.post(canvas_chat_action_url(url, '/proposals/structure'), json={
        'action': 'approve', 'approval_mode': 'automatic', 'expected_revision': canvas['revision'],
        'group_ids': ['1', '2'],
    })
    assert denied.status_code == 409
    assert not reviews
    assert (await canvas_client.get(url)).json()['data']['revision'] == canvas['revision']
