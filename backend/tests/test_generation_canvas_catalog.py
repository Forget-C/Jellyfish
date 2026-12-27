"""卡片目录经公开 HTTP 提供端点及产品分类；不从前端名称猜协议。"""
from tests.canvas_urls import canvas_url, seed_scene_canvas
import pytest
from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # noqa: F401


@pytest.mark.asyncio
async def test_canvas_catalog_exposes_real_ports_groups_and_adoption(canvas_client):
    client = canvas_client
    canvas = (await seed_scene_canvas(client, '/canvases/p', json={'name': '类型目录'})).json()['data']
    response = await client.get(canvas_url(f"/canvases/p/{canvas['id']}/catalog"))
    assert response.status_code == 200, response.text
    cards = {item['type']: item for item in response.json()['data']['cards']}
    assert cards['reference.character']['group'] == '基础内容' and cards['reference.character']['modality'] == 'image'
    free = (await client.post('/canvases', json={'name': '自由目录'})).raise_for_status().json()['data']
    (await client.post('/chapters', json={'id': 'chapter', 'project_id': 'p', 'title': '章节目录',
                                         'index': 2, 'raw_text': '她关上门。'})).raise_for_status()
    chapter = (await client.post('/chapters/chapter/canvases',
                                 params={'project_id': 'p', 'request_id': 'd2f04e63-9d32-4ad2-8230-e96e9f8e52ca'})).raise_for_status().json()['data']
    for url in [f"/canvases/{free['id']}/catalog", canvas_url(f"/canvases/p/{chapter['id']}/catalog"),
                canvas_url(f"/canvases/p/{canvas['id']}/catalog")]:
        entries = (await client.get(url)).raise_for_status().json()['data']['cards']
        assert [(item['type'], item['title']) for item in entries if item.get('category') == '设计与验收'] == [
            ('direction.shot', '镜头卡'), ('review.check', '验收卡'),
        ]
    assert {'review.check', 'processor.audio_track', 'model.text', 'model.image', 'model.video'} <= cards.keys()
    assert (await client.get(canvas_url('/canvases/p/missing/catalog'))).status_code == 404


@pytest.mark.asyncio
async def test_public_output_modality_has_only_four_content_modalities(canvas_client):
    schema = (await canvas_client.get('/openapi.json')).json()
    assert schema['components']['schemas']['CanvasResolvedOutput']['properties']['modality']['enum'] == ['text', 'image', 'video', 'audio']


@pytest.mark.asyncio
async def test_catalog_exposes_type_specific_design_field_defaults(canvas_client):
    canvas = (await seed_scene_canvas(canvas_client, '/canvases/p', json={'name': '字段默认值'})).json()['data']
    response = await canvas_client.get(canvas_url(f"/canvases/p/{canvas['id']}/catalog"))
    cards = {card['type']: card for card in response.json()['data']['cards']}
    fields = {field['id']: field for field in cards['direction.shot']['fields']}
    assert set(fields) == {'narrative_role', 'visible_result', 'estimated_duration', 'sound'}
    assert fields['sound']['label'] == '声音'
    assert fields['sound']['default_value'] == {'text': '', 'state': 'empty', 'purpose': 'design', 'source_locator': ''}
    assert {name for name in cards if name.startswith('direction.')} == {'direction.shot'}
    assert {port['id'] for port in cards['direction.shot']['inputs']} == {'participant', 'text', 'image', 'video'}


@pytest.mark.asyncio
async def test_retired_check_writes_and_non_check_entry_are_rejected(canvas_client):
    client = canvas_client
    canvas = (await client.post('/canvases', json={'name': '唯一入口'})).raise_for_status().json()['data']
    url = f"/canvases/{canvas['id']}"
    document = canvas['document']
    model = {'type': 'model.text', 'id': 'm'}
    for index, card in enumerate([
        {'id': 'criteria', 'type': 'direction.criterion', 'name': '过期'},
        {**model, 'acceptance_requirements': [{'id': 'old', 'content': '旧要求'}]},
        {**model, 'automatic_check': {'enabled': True}},
        {'type': 'review.check', 'id': 'check', 'auto_post_check': True},
    ]):
        response = await client.put(url, json={'request_id': f'stale-{index}', 'expected_revision': 0,
                                               'document': {**document, 'cards': [card]}})
        assert response.status_code == 422, response.text
    document['cards'] = [model, {'type': 'content.text', 'id': 'text', 'text': '材料'}, {'id': 'check', 'type': 'review.check'}]
    document['edges'] = [{'id': 'observe', 'source_card': 'm', 'source_port': 'check_basis', 'target_card': 'check', 'target_port': 'check_basis'}]
    document['input_order'] = {'check': {'check_basis': ['observe']}}
    (await client.put(url, json={'request_id': 'valid', 'expected_revision': 0, 'document': document})).raise_for_status()
    path = url + '/checks/check'
    plan = (await client.get(path)).raise_for_status().json()['data']
    body = {'basis_hash': plan['basis']['basis_hash'], 'expected_revision': 1, 'expected_calls': 0}
    missing = await client.post(path + '/runs', json=body)
    assert missing.status_code == 422 and 'request_id' in missing.text
    for source in ('m', 'text'):
        endpoint = url + '/checks/' + source
        assert (await client.get(endpoint)).status_code == 404
        assert (await client.post(endpoint + '/runs', json={**body, 'request_id': source})).status_code == 404
    assert (await client.get(path + '/reports')).raise_for_status().json()['data'] == []
