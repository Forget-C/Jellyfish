"""检查卡通过公开保存、读取、执行和报告边界验收。"""
from uuid import uuid4
from tests.canvas_urls import append_canvas_path, canvas_url, seed_scene_canvas
from copy import deepcopy

import pytest

from app.models.llm import Provider
from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # noqa: F401


def shot_binding(document, source='shot'):
    """Check fixtures explicitly use a shot. A connection alone is only a candidate."""
    return {'id': f'input-{source}', 'input_port': 'text',
            'source': {'canvas_id': document['id'], 'card_id': source, 'port_id': 'text', 'position': 0}}


def duration_canvas(document):
    """本次生成明确采用的镜头时长，另有一张未采用设计作对照。"""
    document.update(cards=[
        {'id': 'shot', 'type': 'direction.shot', 'estimated_duration': {'text': '12 秒', 'state': 'proposal'}},
        {'id': 'unused', 'type': 'direction.shot', 'estimated_duration': {'text': '30 秒', 'state': 'fact'}},
        {'id': 'model', 'type': 'model.video', 'config': {'seconds': 5}, 'input_bindings': [shot_binding(document)],
         'prompt': {'segments': [{'id': 'rain', 'kind': 'text', 'text': '保留雨声'}]}},
        {'id': 'check', 'type': 'review.check'},
    ], edges=[
        {'id': 'adopt', 'source_card': 'shot', 'source_port': 'text', 'target_card': 'model', 'target_port': 'text'},
    ], input_order={'model': {'text': ['adopt']}})
    return document


def connect_check(document, source='model', port='check_basis', edge_id='observe'):
    document['edges'].append({
        'id': edge_id, 'source_card': source, 'source_port': port,
        'target_card': 'check', 'target_port': 'check_basis',
    })
    document['input_order'].setdefault('check', {}).setdefault('check_basis', []).append(edge_id)


async def save_canvas(client, url, document, revision, *, expected_status=200):
    response = await client.put(url, json={
        'request_id': f'save-{revision}', 'expected_revision': revision, 'document': document,
    })
    assert response.status_code == expected_status, response.text
    return response.json()


@pytest.mark.asyncio
async def test_check_reuses_actual_input_and_preserves_independent_reports(canvas_client):
    client = canvas_client
    canvas = (await seed_scene_canvas(client, '/canvases/p', json={'name': '生成前检查'})).json()['data']
    url = canvas_url(f"/canvases/p/{canvas['id']}")
    checks = (url + f'/checks/check')
    document = duration_canvas(canvas['document'])
    document['cards'][3]['enabled_categories'] = ['P08']
    await save_canvas(client, url, document, 0)
    compiled = (await client.get((url + f'/cards/model/compile'))).json()['data']

    connect_check(document)
    await save_canvas(client, url, document, 1)
    basis = (await client.get(checks)).json()['data']
    assert basis['basis']['target_card_id'] == 'model'
    assert basis['basis']['input']['text'] == compiled['text']
    assert basis['basis']['parameters']['seconds'] == 5
    assert [source['source']['card_id'] for source in basis['basis']['input']['used']] == ['shot']
    assert any(issue['code'] == 'MODEL_REQUIRED' for issue in basis['basis']['input']['diagnostics'])
    assert (await client.get(append_canvas_path(checks, f'/reports'))).json()['data'] == []

    item, = (item for item in basis['items'] if item['category'] == 'P08')
    request = {'expected_revision': basis['basis']['revision'], 'basis_hash': basis['basis']['basis_hash']}
    response = await client.post(append_canvas_path(checks, f'/runs'), json={**request, 'request_id': 'initial'})
    assert response.status_code == 200, response.text
    first = response.json()['data']
    assert first['scope'] == 'all'
    result, = first['results']
    assert result['outcome'] == 'indeterminate'
    assert result['item_id'] == item['id']
    assert '声音' in result['message']

    document = (await client.get(url)).json()['data']['document']
    document['cards'][0]['estimated_duration'] = {'text': '至少 12 秒', 'state': 'fact', 'purpose': 'constraint'}
    await save_canvas(client, url, document, 2)
    assert (await client.post(append_canvas_path(checks, f'/runs'), json={**request, 'request_id': 'stale'})).status_code == 409
    updated = (await client.get(checks)).json()['data']
    response = await client.post(append_canvas_path(checks, f'/runs'), json={
        'request_id': 'updated',
        'expected_revision': updated['basis']['revision'], 'basis_hash': updated['basis']['basis_hash'], 'item_id': item['id'],
    })
    assert response.status_code == 200, response.text
    second = response.json()['data']
    assert second['id'] != first['id'] and second['scope'] == 'item'
    assert second['results'][0]['outcome'] == 'indeterminate'
    assert (await client.get(append_canvas_path(checks, f'/reports'))).json()['data'] == [second, first]
    assert (await client.get(canvas_url(f"/canvases/other/{canvas['id']}/checks/check/reports"))).status_code == 404
    assert (await client.get((url + f'/runtime'))).json()['data']['runs'] == []


@pytest.mark.asyncio
async def test_check_rejects_invalid_and_duplicate_observation_connection(canvas_client):
    client = canvas_client
    canvas = (await seed_scene_canvas(client, '/canvases/p', json={'name': '检查连接限制'})).json()['data']
    url = canvas_url(f"/canvases/p/{canvas['id']}")
    document = duration_canvas(canvas['document'])
    wrong = deepcopy(document)
    connect_check(wrong, port='video')
    await save_canvas(client, url, wrong, 0, expected_status=422)
    wrong = deepcopy(document)
    connect_check(wrong, source='other-canvas-model')
    await save_canvas(client, url, wrong, 0, expected_status=422)
    connect_check(document)
    await save_canvas(client, url, document, 0)
    document['cards'].append({'id': 'second', 'type': 'model.video'})
    connect_check(document, source='second', edge_id='second-observation')
    await save_canvas(client, url, document, 1)
    connect_check(document, source='second', edge_id='duplicate')
    await save_canvas(client, url, document, 2, expected_status=422)
    assert (await client.get(url)).json()['data']['revision'] == 2


@pytest.mark.asyncio
async def test_disabling_business_check_does_not_bypass_invalid_generation_parameters(canvas_client):
    client = canvas_client
    canvas = (await seed_scene_canvas(client, '/canvases/p', json={'name': '独立技术预检'})).json()['data']
    url = canvas_url(f"/canvases/p/{canvas['id']}")
    document = duration_canvas(canvas['document'])
    document['cards'][2].update(model_id='canvas-video', config={'seconds': 5, 'ratio': '16:9', 'seed': 4294967296})
    document['cards'][3]['disabled_items'] = ['P08:model:prompt']
    connect_check(document)
    await save_canvas(client, url, document, 0)
    preview = (await client.get((url + f'/checks/check'))).json()['data']
    assert not next(item for item in preview['items'] if item['category'] == 'P08')['enabled']
    basis = preview['basis']
    assert (await client.post((url + f'/checks/check/runs'), json={
        'request_id': 'initial',
        'expected_revision': basis['revision'], 'basis_hash': basis['basis_hash'],
    })).status_code == 422
    generation = (await client.get((url + f'/cards/model/compile'))).json()['data']
    assert not generation['can_run']
    assert any(issue['code'] == 'INVALID_PARAMETER' for issue in generation['diagnostics'])


@pytest.mark.asyncio
async def test_check_item_applicability_is_independent_of_revision_and_enabled_scope(canvas_client, canvas_file_store):
    client = canvas_client
    async with canvas_file_store['sessions']() as db:
        provider = await db.get(Provider, 'canvas-provider')
        provider.api_key = 'test-key'
        await db.commit()
    canvas = (await seed_scene_canvas(client, '/canvases/p', json={'name': '检查结论适用性'})).json()['data']
    url = canvas_url(f"/canvases/p/{canvas['id']}")
    document = duration_canvas(canvas['document'])
    document['cards'][2].update(model_id='canvas-video', config={'seconds': 5, 'ratio': '16:9'})
    document['cards'][3]['enabled_categories'] = ['P08']
    document['cards'] += [
        {'id': 'second-model', 'type': 'model.video', 'prompt': deepcopy(document['cards'][2]['prompt']), 'input_bindings': [shot_binding(document, 'unused')],
         'model_id': 'canvas-video', 'config': {'seconds': 8, 'ratio': '16:9'}},
        {'id': 'second-check', 'type': 'review.check'},
    ]
    connect_check(document)
    document['edges'] += [
        {'id': 'second-adopt', 'source_card': 'unused', 'source_port': 'text', 'target_card': 'second-model', 'target_port': 'text'},
        {'id': 'second-observe', 'source_card': 'second-model', 'source_port': 'check_basis',
         'target_card': 'second-check', 'target_port': 'check_basis'},
    ]
    document['input_order'].update({'second-model': {'text': ['second-adopt']}, 'second-check': {'check_basis': ['second-observe']}})
    await save_canvas(client, url, document, 0)

    async def preview(card_id='check'):
        response = await client.get((url + f'/checks/{card_id}'))
        assert response.status_code == 200, response.text
        return response.json()['data']

    async def run(current, card_id='check', item_id=None):
        response = await client.post((url + f'/checks/{card_id}/runs'), json={
            'request_id': uuid4().hex,
            'expected_revision': current['basis']['revision'], 'basis_hash': current['basis']['basis_hash'], 'item_id': item_id,
        })
        assert response.status_code == 200, response.text
        return response.json()['data']

    async def sound_item(card_id='check'):
        return next(item for item in (await preview(card_id))['items'] if item['category'] == 'P08')

    first = await run(await preview())
    second = await run(await preview('second-check'), 'second-check')
    first_item, = first['items']
    second_item, = second['items']
    assert first['enabled_item_ids'] == [first_item['id']]
    assert first_item['input_stamp'] and second_item['input_stamp']

    credentials = []
    for _ in range(2):
        response = await client.post((url + f'/precheck'), json={'card_id': 'model'})
        assert response.status_code == 200, response.text
        prepared = response.json()['data']
        assert prepared['preview_token'], prepared['diagnostics']
        credentials.append(prepared['preview_token'])
    assert credentials[0] != credentials[1]
    assert (await sound_item())['input_stamp'] == first_item['input_stamp']

    document['name'] = '无关的画布名称'
    document['cards'][3]['disabled_items'] = [first_item['id']]
    await save_canvas(client, url, document, 1)
    changed_scope = await preview()
    assert changed_scope['basis']['revision'] != first['basis']['revision']
    assert not (await sound_item())['enabled']
    assert (await sound_item())['input_stamp'] == first_item['input_stamp']
    single = await run(changed_scope, item_id=first_item['id'])
    assert single['enabled_item_ids'] == [] and single['scope'] == 'item'
    assert single['results'][0]['item_id'] == first_item['id']

    document['cards'][0]['estimated_duration']['text'] = '10 秒'
    await save_canvas(client, url, document, 2)
    source_changed = (await sound_item())
    assert source_changed['id'] == first_item['id']
    assert source_changed['input_stamp'] != first_item['input_stamp']

    document['cards'][2]['prompt']['segments'][0]['text'] = '保留风声'
    await save_canvas(client, url, document, 3)
    updated = await preview()
    assert (await sound_item())['input_stamp'] != source_changed['input_stamp']
    assert (await sound_item('second-check'))['input_stamp'] == second_item['input_stamp']

    checked_again = await run(updated, item_id=first_item['id'])
    assert checked_again['results'][0]['outcome'] == 'indeterminate'
    document['edges'][1]['source_card'] = 'second-model'
    await save_canvas(client, url, document, 4)
    retargeted = await preview()
    assert retargeted['basis']['target_card_id'] == 'second-model'
    assert [item['id'] for item in retargeted['items'] if item['category'] == 'P08'] == [second_item['id']]
    reports = (await client.get((url + f'/checks/check/reports'))).json()['data']
    assert reports == [checked_again, single, second, first]
    assert (await client.get(url + '/checks/model/reports')).json()['data'] == [checked_again, single, first]


@pytest.mark.asyncio
async def test_free_canvas_generation_card_checks_with_no_observer(canvas_client):
    client = canvas_client
    canvas = (await client.post('/canvases', json={'name': '独立检查'})).json()['data']
    url = f"/canvases/{canvas['id']}"
    doc = canvas['document']
    doc['cards'] = [{'id': 'model', 'type': 'model.video'}, {'id': 'second', 'type': 'model.image'}]
    await save_canvas(client, url, doc, 0)
    target = url + '/checks/model'
    assert (await client.get(target)).status_code == 404
    denied = await client.post(target + '/runs', json={
        'request_id': 'bypass', 'expected_revision': 1, 'basis_hash': '0' * 64})
    assert denied.status_code == 404
    assert (await client.get(target + '/reports')).json()['data'] == []
    second = doc['cards'][1]
    duration_canvas(doc)
    doc['cards'].append(second)
    connect_check(doc)
    await save_canvas(client, url, doc, 1)
    endpoint = url + '/checks/check'
    preview = (await client.get(endpoint)).raise_for_status().json()['data']
    basis = preview['basis']
    response = await client.post(endpoint + '/runs', json={
        'request_id': 'observed', 'expected_revision': basis['revision'], 'basis_hash': basis['basis_hash'],
    })
    report = response.raise_for_status().json()['data']
    assert report['basis']['target_card_id'] == 'model'
    assert report['results'][0]['outcome'] == 'indeterminate'
    assert (await client.get(endpoint + '/reports')).json()['data'] == [report]
    assert (await client.get(url + '/checks/second/reports')).json()['data'] == []
    assert (await client.get(url + '/check-reports/archived')).json()['data'] == []
    assert (await client.get(endpoint + '/reports?project_id=p')).status_code == 404
    assert (await client.get(url)).json()['data']['revision'] == 2


@pytest.mark.asyncio
@pytest.mark.parametrize('kind', ['free', 'scene', 'chapter'])
async def test_reports_follow_target_across_check_entry_points(canvas_client, kind):
    client = canvas_client
    if kind == 'chapter':
        (await client.post('/chapters', json={'id': 'chapter', 'project_id': 'p', 'title': '落日',
                                             'index': 1, 'raw_text': '她关上门。'})).raise_for_status()
        canvas = (await client.post('/chapters/chapter/canvases',
                                    params={'project_id': 'p', 'request_id': str(uuid4())})).raise_for_status().json()['data']
    elif kind == 'scene':
        canvas = (await seed_scene_canvas(client, '/canvases/p', json={'name': '检查'})).json()['data']
    else:
        canvas = (await client.post('/canvases', json={'name': '检查'})).json()['data']
    url = canvas_url(f"/canvases/p/{canvas['id']}") if kind != 'free' else f"/canvases/{canvas['id']}"
    doc = canvas['document']
    fixture = duration_canvas({'id': canvas['id']})
    doc.setdefault('cards', []).extend(fixture['cards'][:-1])
    doc.setdefault('edges', []).extend(fixture['edges'])
    doc.setdefault('input_order', {}).update(fixture['input_order'])
    observed = deepcopy(doc)
    observed['cards'].append(fixture['cards'][-1])
    connect_check(observed)
    await save_canvas(client, url, observed, canvas['revision'])
    endpoint = url + '/checks/check'
    basis = (await client.get(endpoint)).raise_for_status().json()['data']['basis']
    request = {'request_id': 'original', 'expected_revision': basis['revision'], 'basis_hash': basis['basis_hash']}
    bypass = await client.post(url + '/checks/model/runs', json={**request, 'request_id': 'bypass'})
    assert bypass.status_code == 404
    report = (await client.post(endpoint + '/runs', json=request)).raise_for_status().json()['data']
    assert (await client.get(endpoint + '/reports')).json()['data'] == [report]
    await save_canvas(client, url, doc, basis['revision'])
    assert (await client.get(url + '/checks/model/reports')).json()['data'] == [report]
    observed['cards'][-1]['id'] = 'replacement'
    observed['edges'][-1]['target_card'] = 'replacement'
    observed['input_order']['replacement'] = observed['input_order'].pop('check')
    await save_canvas(client, url, observed, basis['revision'] + 1)
    assert (await client.get(url + '/checks/replacement/reports')).json()['data'] == [report]
