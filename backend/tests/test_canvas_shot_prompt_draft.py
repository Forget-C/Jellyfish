"""镜头初稿的选区、审批与实际视频请求。"""
import asyncio
import base64
import json

import httpx
import pytest

from app.api.v1.routes.studio.files import router
from app.models.llm import Model, ModelSettings, Provider
from app.task_worker import TaskWorker
from tests.canvas_urls import append_canvas_path, canvas_url
from tests.test_canvas_assistant_edit_api import assistant_edit_model  # noqa: F401
from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # noqa: F401
from tests.chat_events import canvas_chat_action_url, observe_canvas_turn
from tests.test_generation_canvas_checks import save_canvas
from tests.test_generation_canvas_images import image_storage  # noqa: F401
from tests.test_generation_canvas_runs import runtime  # noqa: F401


@pytest.mark.asyncio
async def test_shot_prompt_uses_only_approved_sources(runtime, image_storage, monkeypatch):
    client, url, doc = runtime.client, runtime.url, runtime.document
    async with runtime.sessions.begin() as db:
        model = await db.get(Model, runtime.model_id)
        model.capability_profile = {'tool_calling': {'declaration': 'supported'}}
        db.add(ModelSettings(id=1, default_text_model_id=model.id))
        db.add(Provider(id='video', provider_key='volcengine', name='video', api_key='local', base_url='https://video.test/v1'))
        await db.flush()
        db.add(Model(id='seed', name='doubao-seedance', category='video', provider_id='video', params={}))
    runtime.app.include_router(router, prefix='/files')
    plans = {'one': ('推门', 5), 'two': ('入室', 6)}
    doc.update(cards=[{'id': 'shot', 'type': 'direction.shot', 'name': '入场',
                       'visible_result': {'text': '先推门后入室', 'state': 'fact'},
                       'estimated_duration': {'text': '11 秒', 'state': 'proposal'},
                       'productions': [{'model_card_id': key, 'role': 'segment'} for key in plans]},
                      {'id': 'unused', 'type': 'content.text', 'text': '不要浏览其他内容'}], edges=[], input_order={})
    for key, (_, seconds) in plans.items():
        upload = await client.post('/files/upload', files={'file': (key + '.png', key.encode(), 'image/png')},
                                   data={'project_id': runtime.project_id, 'usage_kind': 'canvas_upload', 'source_ref': runtime.canvas_id})
        file_id = upload.raise_for_status().json()['data']['id']
        frame = 'frame-' + key
        doc['cards'].extend([{'id': frame, 'type': 'content.image', 'file_id': file_id},
            {'id': key, 'type': 'model.video', 'model_id': 'seed', 'config': {'ratio': '16:9', 'seconds': seconds},
             'input_bindings': [{'id': frame, 'input_port': 'first_frame', 'source': {
                 'canvas_id': runtime.canvas_id, 'card_id': frame, 'port_id': 'image', 'position': 0}}]}])
        doc['edges'].append({'id': frame, 'source_card': frame, 'source_port': 'image',
                             'target_card': key, 'target_port': 'first_frame'})
        doc['input_order'][key] = {'first_frame': [frame]}
    await save_canvas(client, url, doc, 1)
    original = httpx.AsyncClient.send
    reads = []
    sent = []

    async def respond(session, request, **kwargs):
        if request.url.host == 'video.test':
            sent.append(json.loads(request.content))
            return httpx.Response(200, request=request, json={'id': 'task-' + str(len(sent))})
        if request.url.host != 'frozen.test':
            return await original(session, request, **kwargs)
        body = json.loads(request.content)
        messages = body['messages']
        start = max(i for i, message in enumerate(messages) if message['role'] == 'user')
        results = [message['content'] for message in messages[start:] if message['role'] == 'tool']
        message = {'role': 'assistant', 'content': '已准备初稿'}
        if results and action == 'inspect':
            reads.append(str(results[0]))
        elif len(results) < 2:
            name = 'preview_canvas_changes' if results else 'read_canvas'
            if results:
                reads.append(str(results[0]))
            args = {'groups': [{'title': '片段初稿', 'changes': [
                {'kind': 'edit_field', 'change': {'card_id': key, 'text': text, 'target': {
                    'kind': 'model_prompt_segment', 'segment_id': 'body', 'basis_ids': ['shot', 'frame-' + key]}}}
                for key, (text, _) in plans.items()]}]} if results else {
                    'unread': {'card_ids': ['shot', 'one', 'two']},
                    'inspect': {'include_history': True},
                }.get(action, {})
            message['tool_calls'] = [{'id': name + str(len(reads)), 'type': 'function',
                                      'function': {'name': name, 'arguments': json.dumps(args)}}]
        return httpx.Response(200, request=request, json={'id': 'answer', 'object': 'chat.completion', 'created': 1,
            'model': body['model'], 'choices': [{'index': 0, 'finish_reason': 'tool_calls' if 'tool_calls' in message else 'stop', 'message': message}]})

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    for action in ['unread', 'reject', 'approve']:
        saved = (await client.get(url)).json()['data']
        turn = await observe_canvas_turn(client, append_canvas_path(url, '/assistant'), json={
            'request_id': action, 'text': '按选中镜头分别编写两段视频的提示词初稿',
            'context': {'draft': saved['document'], 'revision': saved['revision'], 'scope': 'selection', 'card_ids': ['shot']}})
        if action == 'unread':
            assert not turn.detail.get('proposal'), turn.detail
            continue
        assert reads and 'frame-one' in reads[-1] and 'frame-two' in reads[-1] and '不要浏览其他内容' not in reads[-1], reads
        assert 'native_audio_output' in reads[-1] and 'segment_index' in reads[-1]
        assert turn.detail['proposal'], turn.detail
        for edit in turn.detail['proposal']['groups'][0]['edits']:
            key = edit['card_id']
            preview = edit['prompt_preview']
            assert preview['text'] == plans[key][0]
            assert preview['parameters']['seconds'] == plans[key][1]
            assert preview['uses'] == {'frame-' + key: ['first_frame']}
        decision = await client.post(canvas_chat_action_url(url, '/proposals/' + action), json={
            'action': action, 'expected_revision': saved['revision']})
        assert decision.status_code == 200, decision.text
        reopened = (await client.get(url)).json()['data']['document']
        if action == 'reject':
            assert reopened == saved['document']
    transport = httpx.AsyncClient(transport=httpx.MockTransport(lambda req: httpx.Response(500)))
    worker = TaskWorker(runtime.sessions, client=transport)
    try:
        for key, (text, seconds) in plans.items():
            card = next(item for item in reopened['cards'] if item['id'] == key)
            assert [item['card_id'] for item in card['prompt_basis']] == ['shot', 'frame-' + key]
            assert all(len(item['fingerprint']) == 64 for item in card['prompt_basis'])
            if key == 'two':
                endpoint = url + '/checks/two'
                basis = (await client.get(endpoint)).raise_for_status().json()['data']['basis']
                report = (await client.post(endpoint + '/runs', json={
                    'expected_revision': basis['revision'], 'basis_hash': basis['basis_hash'],
                })).raise_for_status().json()['data']
            preview = (await client.post(url + '/precheck', json={'card_id': key})).json()['data']
            assert preview['can_run'] and preview['input']['text'] == text, preview
            (await client.post(url + '/runs', json={'request_id': key, 'preview_token': preview['preview_token']})).raise_for_status()
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
            state = (await client.get(url + '/runtime')).json()['data']
            assert len(sent) == list(plans).index(key) + 1, [(node['status'], node['error_message']) for run in state['runs'] for node in run['nodes']]
            assert sent[-1]['duration'] == seconds and sent[-1]['ratio'] == '16:9'
            assert sent[-1]['content'][0]['text'] == text
            frame = sent[-1]['content'][1]
            assert frame['role'] == 'first_frame' and frame['image_url']['url'].endswith(base64.b64encode(key.encode()).decode())
        action = 'inspect'
        current = (await client.get(url)).json()['data']
        await observe_canvas_turn(client, append_canvas_path(url, '/assistant'), json={
            'request_id': 'inspect', 'text': '核对这段的镜头和历史产物、报告',
            'context': {'draft': current['document'], 'revision': current['revision'], 'scope': 'selection', 'card_ids': ['two']}})
        assert report['id'] in reads[-1] and '先推门后入室' in reads[-1] and 'frame-one' not in reads[-1], reads[-1]
        assert any(run['id'] in reads[-1] for run in state['runs'] if run['nodes'][0]['card_id'] == 'two')
    finally:
        await transport.aclose()
        worker.text_pool.shutdown(wait=False)


@pytest.mark.asyncio
@pytest.mark.usefixtures('assistant_edit_model')
async def test_chapter_reads_only_applicable_explanations_and_previous_shot(canvas_client, monkeypatch):
    client = canvas_client
    raw = '她回头。她举起伞。'
    (await client.post('/chapters', json={'id': 'ch', 'project_id': 'p', 'title': '雨', 'index': 1,
                                         'raw_text': raw})).raise_for_status()
    canvas = (await client.post('/chapters/ch/canvases', params={
        'project_id': 'p', 'request_id': '11111111-1111-4111-a111-111111111111'})).raise_for_status().json()['data']
    draft = canvas['document']
    fixed = draft['fixed_source']
    draft['cards'].extend([
        {'id': 'scene', 'type': 'content.text', 'text': raw[4:]},
        {'id': 'previous', 'type': 'direction.shot', 'name': '前镜回头'},
        {'id': 'shot', 'type': 'direction.shot', 'name': '举伞',
         'productions': [{'model_card_id': 'video', 'role': 'segment'}]},
        {'id': 'video', 'type': 'model.video'}, {'id': 'actor', 'type': 'content.character', 'name': '阿玲'},
    ])
    source = {'card_id': fixed['card_id'], 'start': 4, 'end': len(raw)}
    origins = {}
    for key, prefix, shot, span in [
        ('meaning', 'source_explanation', 'shot', source), ('camera', 'note', 'shot', source),
        ('unrelated', 'note', 'previous', source),
        ('outside', 'note', 'shot', {**source, 'start': 0, 'end': 4}),
    ]:
        draft['cards'].append({'id': key, 'type': 'content.text', 'text': key})
        origins[key] = {'semantic_key': prefix + ':' + key, 'sources': [span],
                        'applicability': {'shot_ids': [shot], 'fields': [], 'phase': 'all', 'occurrence_ids': []}}
    draft['storyboard'] = {'mode': 'complete', 'source_version': fixed['chapter_version'], 'task_id': None,
        'origins': origins, 'objects': [{'object_id': 'woman', 'description_card_id': 'actor', 'reference_card_id': 'portrait'}],
        'scenes': [{'card_id': 'scene', 'scene_id': 'rain', 'title': '雨中', 'start': 4, 'end': len(raw),
                    'task_id': None, 'shot_ids': ['shot']}],
        'shots': [{'shot_id': key, 'card_id': key, 'group_id': key, 'object_ids': ['woman'], 'model_card_ids': []}
                  for key in ('previous', 'shot')]}
    original = httpx.AsyncClient.send
    pages = []

    async def respond(session, request, **kwargs):
        if request.url.host != 'example.test':
            return await original(session, request, **kwargs)
        body = json.loads(request.content)
        pages.extend(json.loads(message['content']) for message in body['messages'] if message['role'] == 'tool')
        message = {'role': 'assistant', 'content': '已核对拍摄解释'}
        if not pages:
            message['tool_calls'] = [{'id': 'read', 'type': 'function', 'function': {'name': 'read_canvas', 'arguments': '{}'}}]
        return httpx.Response(200, request=request, json={'id': 'answer', 'object': 'chat.completion', 'created': 1,
            'model': body['model'], 'choices': [{'index': 0, 'finish_reason': 'stop' if pages else 'tool_calls', 'message': message}]})

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    url = canvas_url(f"/canvases/p/{canvas['id']}")
    turn = await observe_canvas_turn(client, append_canvas_path(url, '/assistant'), json={
        'request_id': 'read-scene', 'text': '核对当前制作片段与前镜的承接和拍摄解释',
        'context': {'draft': draft, 'revision': canvas['revision'], 'scope': 'selection', 'card_ids': ['video']}})
    assert pages, turn.detail
    page = pages[-1]
    assert page['target_card_ids'] == ['video']
    assert {card['id'] for card in page['cards']} == {
        'video', 'shot', 'previous', 'scene', fixed['card_id'], 'actor', 'meaning', 'camera',
    }
    assert page['production_context']['meaning']['kind'] == 'source_explanation'
    assert page['production_context']['camera']['kind'] == 'shooting_note'
    assert next(card['text'] for card in page['cards'] if card['id'] == fixed['card_id']) == raw[4:]
