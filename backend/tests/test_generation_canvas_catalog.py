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
            ('direction.shot', '镜头卡'), ('direction.criterion', '验收要求卡'), ('review.check', '验收卡'),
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
    fields = lambda kind: {field['id']: field['default_value'] for field in cards[kind]['fields']}
    assert not fields('direction.criterion')
    assert not cards['direction.criterion']['inputs']
    assert [port['id'] for port in cards['direction.criterion']['outputs']] == ['criterion']
    assert set(fields('direction.shot')) == {'narrative_role', 'visible_result', 'estimated_duration'}
    assert {name for name in cards if name.startswith('direction.')} == {'direction.shot', 'direction.criterion'}
    assert {port['id'] for port in cards['direction.shot']['inputs']} == {'participant', 'text', 'image', 'video'}
