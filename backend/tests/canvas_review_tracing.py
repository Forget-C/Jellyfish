"""独立画布生成成果、选片与历史另存验收。"""
import json
from uuid import uuid4

from tests.canvas_tracing import trial, run_image
from tests.output_tracing import attributes, receiver  # pylint: disable=unused-import
from tests.person_tracing import data, images
from tests.simplification_baseline import workload, wait_for
from tests.agent_validation.controlled import provider
from tests.person_tracing import reference_colors


def save(client, url, saved):
    receipt = data(client.put(url, json=dict(request_id=str(uuid4()), expected_revision=saved['revision'],
                                             document=saved['document'])))
    reopened = data(client.get(url))
    assert reopened['revision'] == receipt['revision'] == saved['revision'] + 1
    return reopened


def shot(saved):
    return next(card for card in saved['document']['cards'] if card['type'] == 'direction.shot')


def test_review(receiver):
    endpoint, batches = receiver
    messages = []

    def review(request):
        content = request['messages'][1]['content']
        item, = json.loads(content[0]['text'])['requirements']
        return json.dumps(dict(results=[dict(item_id=item['item_id'], outcome='risk', message='夜色不足',
                                           suggestion='雨夜街道', visible_evidence='街面明亮')]))

    def mixed(receipts, case):
        chat = provider(messages, iter([(review, 'stop')]))

        class Provider(images(receipts, case)):
            def do_POST(self):
                if self.path == '/v1/chat/completions':
                    chat.do_POST(self)
                elif len(receipts) == 2:
                    images(receipts, case, expected_prompt='雨夜街道').do_POST(self)
                else:
                    super().do_POST()
        return Provider

    with workload(None, endpoint, endpoint, shared_images=True, provider_handler=mixed) as (client, _, receipts, launch):
        base = data(client.get('/api/v1/llm/providers/provider'))['base_url']
        assert base.startswith('http://127.0.0.1:')
        data(client.post('/api/v1/llm/providers', json=dict(id='vision', provider_key='aliyun_bailian',
             name='vision', api_key='synthetic', base_url=base)))
        data(client.post('/api/v1/llm/models', json=dict(id='view', provider_id='vision',
             name='qwen3-vl-plus', category='text')))
        url, target, _ = trial(client)
        saved = data(client.get(url))
        shot(saved)['productions'][0]['position_id'] = 'start'
        shot(saved)['production_positions'] = [dict(position_id='start', purpose='start_frame')]
        saved = save(client, url, saved)
        worker = launch()

        def generate():
            preview = data(client.post(url + '/precheck', json=dict(card_id=target)))
            return run_image(client, worker, url, target, preview)['run_id']

        first, second = generate(), generate()
        state = data(client.get(url + '/runtime'))
        node, = next(run['nodes'] for run in state['runs'] if run['id'] == first)
        copy = data(client.get(url + f"/runs/{first}/nodes/{node['id']}/outputs/0/content"))
        current, = state['current_outputs'][target]
        assert current['file_id'] != copy['file_id'] == node['outputs'][0]['file_id']
        pick = dict(card_id=target, run_id=second, position=0, modality='image', file_id=current['file_id'])
        shot(saved)['production_positions'][0]['selection'] = pick
        saved['document']['cards'].append(copy)
        doc = saved['document']
        check = uuid4().hex
        doc['cards'].append(dict(id=check, type='review.check', check_model_id='view',
                                 acceptance_requirements=[dict(id='night', content='夜色', stage='post')]))
        doc['edges'].append(dict(id='observe', source_card=copy['id'], source_port='check_basis',
                                 target_card=check, target_port='check_basis'))
        doc['input_order'][check] = {'check_basis': ['observe']}
        saved = save(client, url, saved)
        assert shot(saved)['production_positions'][0]['selection'] == pick
        assert len(receipts) == 2
        checks = url + '/checks/' + check
        inspect = checks + '/contents/' + copy['id']
        preview = data(client.get(inspect))
        assert preview['estimated_calls'] == 1, preview.get('items')
        accepted = data(client.post(inspect + '/runs', json=dict(request_id=uuid4().hex, expected_calls=1,
            expected_revision=preview['revision'], basis_hash=preview['basis']['basis_hash'])))
        wait_for(worker, lambda: data(client.get(checks + '/reports'))[0]['results'])
        report, = data(client.get(checks + '/reports'))
        assert report['id'] == accepted['id']
        assert report['results'][0]['suggestion'] == '雨夜街道', report['results']
        assert len(messages) == 1
        message = messages[0]
        _, observed = message['request']['messages'][1]['content']
        assert reference_colors(dict(images=[dict(image_url=observed['image_url']['url'])])) == [1]
        assert '_traceparent' not in str(message)
        assert report['content']['file_id'] == copy['file_id']
        assert report['results'][0]['outcome'] == 'risk'
        assert data(client.get(url))['revision'] == saved['revision'] and len(receipts) == 2
        card = next(card for card in saved['document']['cards'] if card['id'] == target)
        card['prompt']['segments'][0]['text'] = report['results'][0]['suggestion']
        changed = save(client, url, saved)
        assert len(receipts) == 2
        third = generate()
        assert third not in (first, second)
        assert receipts == [('/v1/images/edits', [22, 11], True, False)] * 3
        assert len(messages) == 1
        reopened = data(client.get(url))
        assert any(card['id'] == copy['id'] and card['file_id'] == copy['file_id']
                   for card in reopened['document']['cards'])
        assert shot(reopened)['production_positions'][0]['selection'] == pick
        assert data(client.get(url + '/runtime'))['current_outputs'][target][0]['file_id'] != pick['file_id']
    spans = [s for batch in batches for r in batch.resource_spans for scope in r.scope_spans for s in scope.spans]
    fields = [attributes([s], s.name) for s in spans]
    selected, = [item for item in fields if 'canvas.selected' in item]
    assert selected['canvas.selected'].values[0].string_value == ':'.join([target, second, pick['file_id']])
    assert selected['canvas.history'].values[0].string_value == ':'.join([copy['id'], first, copy['file_id']])
    review_span, = [s for s in spans if s.name == 'canvas.review']
    checked = attributes([review_span], review_span.name)
    assert checked['canvas.report_id'] == report['id'] and checked['canvas.check_id'] == check
    assert checked['canvas.card_id'] == copy['id'] and checked['canvas.file_id'] == copy['file_id']
    execution, = [s for s in spans if s.name == 'task.execute' and s.parent_span_id == review_span.span_id]
    assert attributes([execution], execution.name)['canvas.suggestion'] is True
    edited, = [item for item in fields if 'canvas.prompt_changed' in item]
    assert edited['canvas.revision'] == changed['revision']
    assert [v.string_value for v in edited['canvas.prompt_changed'].values] == [target]
    assert {item['canvas.run_id'] for item in fields if item.get('canvas.action') == 'single'} == {first, second, third}
    for marker in ('private-marker', '雨夜街道', '街面明亮', 'image_url', 'data:image', 'http://', 'https://'):
        assert marker not in str(batches).replace('https://opentelemetry.io/schemas/', ''), marker
