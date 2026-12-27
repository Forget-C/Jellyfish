"""叙事设计通过公开 HTTP 保存并发布完整本卡设计。"""
from tests.canvas_urls import canvas_url, seed_scene_canvas
import pytest
from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # noqa: F401

@pytest.mark.asyncio
@pytest.mark.parametrize('kind,identity,fields', [
    ('shot', 'shot_id', {'narrative_role': '揭示选择', 'visible_result': '拿起钥匙', 'estimated_duration': '约五秒'}),
    ('shot', 'shot_id', {'narrative_role': '揭示选择', 'visible_result': '拿起钥匙', 'estimated_duration': '约五秒', 'sound': '钥匙碰响'}),
])
async def test_independent_narrative_cards_keep_complete_fields_and_stable_identity(canvas_client, kind, identity, fields):
    canvas = (await seed_scene_canvas(canvas_client, '/canvases/p', json={'name': '叙事'})).json()['data']
    url = canvas_url(f"/canvases/p/{canvas['id']}")
    card = {'id': 'design', 'type': 'direction.' + kind, 'name': '决定', **{key: {'state': 'undecided', 'text': value} for key, value in fields.items()}}
    if identity:
        card[identity] = 'stable'
    doc = canvas['document']
    doc['cards'] = [card]
    saved = await canvas_client.put(url, json={'request_id': 'save', 'expected_revision': 0, 'document': doc})
    assert saved.status_code == 200, saved.text
    output = (await canvas_client.get(url + '/cards/design/outputs')).json()['data']['outputs']
    assert output[0]['payload']['adoption'] == 'whole_card'
    for key, value in fields.items():
        assert output[0]['payload']['fields'][key]['text'] == value
        assert output[0]['payload']['fields'][key]['state'] == 'undecided'
    if identity:
        assert output[1]['payload'] == {'kind': 'narrative_reference', 'category': kind, 'reference_id': 'stable', 'name': '决定'}
    reopened = (await canvas_client.get(url)).json()['data']['document']['cards'][0]
    assert reopened['name'] == '决定'
    if 'sound' in fields:
        assert reopened['sound']['text'] == '钥匙碰响'
    else:
        # 旧镜头重存和发布都不应凭空多出空声音字段。
        assert 'sound' not in reopened
        assert 'sound' not in output[0]['payload']['fields']


from tests.test_generation_canvas_runs import runtime  # noqa: F401
from tests.test_generation_canvas_images import image_storage  # noqa: F401


@pytest.mark.asyncio
async def test_linking_shot_only_provides_a_candidate(canvas_client):
    canvas = (await canvas_client.post('/canvases', json={})).json()['data']
    url = '/canvases/' + canvas['id']
    doc = canvas['document']
    doc.update(cards=[
        {'id': 'shot', 'type': 'direction.shot', 'visible_result': {'state': 'proposal', 'text': '握伞'},
         'estimated_duration': {'state': 'proposal', 'text': '约十秒'}},
        {'id': 'video', 'type': 'model.video', 'config': {'seconds': 5},
         'prompt': {'segments': [{'kind': 'text', 'id': 'p', 'text': '回头'}]}}
    ], edges=[{'id': 'candidate', 'source_card': 'shot', 'source_port': 'text',
               'target_card': 'video', 'target_port': 'text'}], input_order={'video': {'text': ['candidate']}})
    saved = await canvas_client.put(url, json={'request_id': 'link', 'expected_revision': 0, 'document': doc})
    assert saved.is_success, saved.text
    video = (await canvas_client.get(url)).json()['data']['document']['cards'][1]
    assert not video['input_bindings']
    assert video['config']['seconds'] == 5
    assert video['prompt']['segments'][0]['text'] == '回头'
