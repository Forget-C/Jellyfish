"""独立试拍画布与图片提供方实收。"""
import asyncio
from io import BytesIO
import json
from uuid import uuid4

import httpx
from PIL import Image

from tests.agent_validation.controlled import CHAPTER, provider
from tests.chat_events import canvas_chat_action_url, observe_canvas_turn
from tests.canvas_urls import canvas_url
from tests.output_tracing import attributes, receiver  # pylint: disable=unused-import
from tests.person_tracing import images, data
from tests.simplification_baseline import wait_for, workload


def trial(client):
    data(client.post('/api/v1/llm/models', json=dict(id='photo', name='gpt-image-1', category='image',
        provider_id='provider', capability_profile={'image_modes': {'edit': {'supported': True}}})))
    canvas = data(client.post(CHAPTER + '/canvases', params=dict(project_id='project', request_id=str(uuid4()))))
    url = canvas_url('/api/v1/studio/generation-canvases/project/' + canvas['id'])
    doc = canvas['document']
    target = uuid4().hex
    card = dict(id=target, type='model.image', model_id='photo', input_bindings=[],
                config=dict(count=1, target_ratio='1:1', resolution_profile='standard'),
                prompt=dict(segments=[dict(id='body', kind='text', text='private-marker')]))
    shot = dict(id=uuid4().hex, type='direction.shot', visible_result=dict(text='镜头候选', state='fact'),
                productions=[dict(model_card_id=target, role='start_frame')])
    doc.update(cards=[*doc['cards'], shot, card], edges=[], input_order={target: {'image': ['second', 'first']}})
    files = []
    for source, color in [('first', 11), ('second', 22)]:
        image = BytesIO()
        Image.new('RGB', (16, 16), (color, 0, 0)).save(image, 'PNG')
        file = data(client.post('/api/v1/studio/files/upload', files={'file': ('ref.png', image.getvalue(), 'image/png')},
                                data=dict(project_id='project', usage_kind='canvas_upload', source_ref=canvas['id'])))
        files.insert(0, file['id'])
        doc['cards'].append(dict(id=source, type='content.image', file_id=file['id']))
        doc['edges'].append(dict(id=source, source_card=source, source_port='image', target_card=target, target_port='image'))
        card['input_bindings'].insert(0, dict(id=source, input_port='image', source=dict(
            canvas_id=canvas['id'], card_id=source, port_id='image', position=0)))
    data(client.put(url, json=dict(request_id=str(uuid4()), expected_revision=canvas['revision'], document=doc)))
    return url, target, files


def run_image(client, worker, url, target, preview, *, selection=False):
    command = dict(request_id=str(uuid4()), preview_token=preview['preview_token'])
    if selection:
        item, = data(client.post(url + '/run-selection', json=[dict(command, card_id=target)]))
        assert item['status'] == 'accepted', item
        accepted = item['receipt']
    else:
        accepted = data(client.post(url + '/runs', json=command))
    assert accepted['card_id'] == target
    task, = accepted['task_ids']
    wait_for(worker, lambda: data(client.get('/api/v1/film/tasks/' + task + '/status'))['status'] in ('succeeded', 'failed'))
    result = data(client.get('/api/v1/film/tasks/' + task + '/result'))
    assert result['status'] == 'succeeded', result.get('error')
    recovered = data(client.post(url + '/run-receipt', json=command))
    assert recovered == accepted
    state = data(client.get(url + '/runtime'))
    output, = state['current_outputs'][target]
    assert output['file_id'] == result['outputs'][0]['file_id']
    return accepted


async def update_prompt(client, url, target, replies):
    saved = data(client.get(url))
    shot, = [card for card in saved['document']['cards'] if card['type'] == 'direction.shot']
    change = dict(card_id=target, text='雨夜街道', target=dict(kind='model_prompt_segment', segment_id='body',
                                                         match_text='private-marker', basis_ids=[shot['id']]))
    for number, (name, arguments) in enumerate([
        ('read_canvas', {}),
        ('preview_canvas_changes', dict(groups=[dict(title='镜头提示词', changes=[dict(kind='edit_field', change=change)])])),
    ]):
        call = dict(id='call_' + str(number), type='function', function=dict(name=name, arguments=json.dumps(arguments)))
        replies.append(([call], 'tool_calls'))
    replies.append(('已准备提示词', 'stop'))
    request = str(uuid4())
    async with httpx.AsyncClient(base_url=client.base_url, trust_env=False) as session:
        turn = await observe_canvas_turn(session, url, json=dict(request_id=request, text='按选中镜头更新首帧生成卡提示词',
            context=dict(draft=saved['document'], revision=saved['revision'], scope='selection', card_ids=[shot['id']])))
    assert turn.detail.get('proposal'), turn.detail
    assert turn.detail['proposal']['groups'][0]['edits'][0]['after'] == '雨夜街道'
    assert data(client.get(url))['revision'] == saved['revision']
    data(client.post(canvas_chat_action_url(url, '/proposals/' + request),
                     json=dict(action='approve', expected_revision=saved['revision'])))
    reopened = data(client.get(url))
    card, = [card for card in reopened['document']['cards'] if card['id'] == target]
    assert card['prompt']['segments'][0]['text'] == '雨夜街道'
    return shot['id']


def test_trial(receiver):
    endpoint, batches = receiver
    messages, replies = [], []

    def mixed(receipts, case):
        chat = provider(messages, iter(replies))

        class Provider(images(receipts, case)):
            def do_POST(self):
                if self.path == '/v1/chat/completions':
                    chat.do_POST(self)
                else:
                    if receipts:
                        images(receipts, case, expected_prompt='雨夜街道').do_POST(self)
                    else:
                        super().do_POST()
        return Provider

    with workload(None, endpoint, endpoint, shared_images=True, provider_handler=mixed) as (client, _, receipts, launch):
        data(client.patch('/api/v1/llm/models/model', json=dict(
            capability_profile={'tool_calling': {'declaration': 'supported'}, 'max_input_tokens': 32000})))
        url, target, files = trial(client)
        preview = data(client.post(url + '/precheck', json=dict(card_id=target)))
        assert preview['can_run'], preview['diagnostics']
        assert [item['file_id'] for item in preview['input']['media']] == files
        assert not receipts and not messages
        worker = launch()
        accepted = run_image(client, worker, url, target, preview)
        assert receipts == [('/v1/images/edits', [22, 11], True, False)]
        shot = asyncio.run(update_prompt(client, url, target, replies))
        assert len(messages) == 3 and '镜头候选' in str(messages[1])
        assert len(receipts) == 1
        fresh = data(client.post(url + '/precheck', json=dict(card_id=target)))
        assert fresh['input']['text'] == '雨夜街道'
        second = run_image(client, worker, url, target, fresh, selection=True)
        assert receipts[1:] == [('/v1/images/edits', [22, 11], True, False)]
    spans = [s for batch in batches for r in batch.resource_spans for scope in r.scope_spans for s in scope.spans]
    previews = [s for s in spans if s.name.endswith('/precheck')]
    assert len(previews) == 2
    for span in previews:
        fields = attributes([span], span.name)
        assert fields['canvas.card_id'] == target
        assert [item.string_value for item in fields['canvas.references'].values] == ['image:reference:' + f for f in files]
    for action, receipt in [('single', accepted), ('selection', second)]:
        submitted, = [s for s in spans if s.name == 'canvas.submit'
                      and attributes([s], s.name)['canvas.action'] == action]
        actual = attributes([submitted], submitted.name)
        assert actual['canvas.run_id'] == receipt['run_id']
        if action == 'selection':
            assert [item.string_value for item in actual['canvas.prompt_basis'].values] == [shot]
        else:
            assert 'canvas.prompt_basis' not in actual
        execution, = [s for s in spans if s.name == 'task.execute' and s.parent_span_id == submitted.span_id]
        for span in (submitted, execution):
            actual = attributes([span], span.name)
            assert actual['task.id'] == receipt['task_ids'][0]
            assert actual['canvas.references'] == fields['canvas.references']
    tools = [attributes([s], s.name) for s in spans if s.name == 'tool.request']
    candidate, = [tool for tool in tools if tool.get('tool.name') == 'preview_canvas_changes']
    assert [item.string_value for item in candidate['canvas.prompt_candidates'].values] == [target]
    for marker in ('private-marker', 'image_url', 'data:image', 'http://', 'https://'):
        leaks = [(s.name, a.key) for s in spans for a in s.attributes if marker in str(a.value)]
        assert not leaks, (marker, leaks)
        assert marker not in str(batches).replace('https://opentelemetry.io/schemas/', ''), marker
