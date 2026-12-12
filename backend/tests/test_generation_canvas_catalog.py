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
    assert cards['direction.shot']['category'] == '叙事与镜头'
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
    assert fields('direction.criterion')['standard']['purpose'] == 'constraint'
    assert set(fields('direction.shot')) == {'narrative_role', 'visible_result', 'estimated_duration'}
    assert {name for name in cards if name.startswith('direction.')} == {'direction.shot', 'direction.criterion'}
    assert {port['id'] for port in cards['direction.shot']['inputs']} == {'participant', 'acceptance_basis', 'text', 'image', 'video'}
