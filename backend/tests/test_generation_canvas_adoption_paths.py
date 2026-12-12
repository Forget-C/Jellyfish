"""来源多路径采用和解除经公开 HTTP 验证。"""
from tests.canvas_urls import canvas_url, seed_scene_canvas
import pytest
from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # noqa: F401


@pytest.mark.asyncio
async def test_requirement_paths_release_independently(canvas_client):
    client = canvas_client
    canvas = (await seed_scene_canvas(client, '/canvases/p', json={'name': '逐路径解除'})).json()['data']
    url = canvas_url(f"/canvases/p/{canvas['id']}")
    doc = canvas['document']
    shared = {'id': 'shared', 'type': 'direction.criterion', 'name': '标准一', 'criterion_id': 'rule',
              'acceptance_requirements': [{'id': 'one', 'content': '来源唯一正文'}]}
    ref = {'id': 'ref', 'kind': 'requirement', 'card_id': 'shared', 'requirement_id': 'one'}
    doc.update(cards=[shared, {'id': 'model', 'type': 'model.text', 'prompt': {'segments': [ref]}}],
               edges=[{'id': 'link', 'source_card': 'shared', 'source_port': 'criterion',
                       'target_card': 'model', 'target_port': 'acceptance_basis'}],
               input_order={'model': {'acceptance_basis': ['link']}})
    for revision in range(4):
        shared['name'] = '标准' + str(revision)
        response = await client.put(url, json={'request_id': str(revision), 'expected_revision': revision, 'document': doc})
        assert response.status_code == 200, response.text
        compiled = (await client.get(url + '/cards/model/compile')).json()['data']
        assert compiled['text'].count('来源唯一正文') == (1 if revision < 3 else 0)
        assert '标准' not in compiled['text']
        if revision == 0:
            shared['acceptance_requirements'][0]['enabled'] = False
        elif revision == 1:
            doc.update(edges=[], input_order={})
        else:
            doc['cards'][1]['prompt']['segments'] = []


@pytest.mark.asyncio
async def test_equal_requirement_text_keeps_distinct_sources(canvas_client):
    canvas = (await seed_scene_canvas(canvas_client, '/canvases/p', json={'name': '同文不同身份'})).json()['data']
    url = canvas_url(f"/canvases/p/{canvas['id']}")
    doc = canvas['document']
    doc.update(cards=[*[
        {'id': name, 'type': 'direction.criterion', 'criterion_id': name, 'name': name,
         'acceptance_requirements': [{'id': 'one', 'content': '相同标准正文'}]} for name in ['first', 'second']],
        {'id': 'model', 'type': 'model.text', 'prompt': {'segments': [
            {'id': name, 'kind': 'requirement', 'card_id': name, 'requirement_id': 'one'} for name in ['first', 'second']
        ]}}])
    saved = await canvas_client.put(url, json={'request_id': 'save', 'expected_revision': 0, 'document': doc})
    assert saved.status_code == 200, saved.text
    compiled = (await canvas_client.get(url + '/cards/model/compile')).json()['data']
    assert compiled['text'].count('相同标准正文') == 2
    assert {item['source']['card_id'] for item in compiled['used']} == {'first', 'second'}


@pytest.mark.asyncio
async def test_missing_effective_source_blocks_only_adopted_design_and_retains_protection(canvas_client):
    canvas = (await seed_scene_canvas(canvas_client, '/canvases/p', json={'name': '失效来源草稿'})).json()['data']
    url = canvas_url(f"/canvases/p/{canvas['id']}")
    source = {'canvas_id': canvas['id'], 'card_id': 'a', 'port_id': 'text', 'position': 0}
    doc = canvas['document']
    doc.update(cards=[{'id': 'a', 'type': 'content.text', 'text': '参考正文'},
        {'id': 'b', 'type': 'direction.shot', 'name': '镜头',
         'visible_result': {'state': 'fact', 'document': {'segments': [{'id': 'ref', 'kind': 'reference', 'source': source}]}}},
        {'id': 'd', 'type': 'model.text', 'input_bindings': [
            {'id': 'shot', 'input_port': 'text', 'source': {**source, 'card_id': 'b'}}]}], edges=[
        {'id': 'ab', 'source_card': 'a', 'source_port': 'text', 'target_card': 'b', 'target_port': 'text'},
        {'id': 'sd', 'source_card': 'b', 'source_port': 'text', 'target_card': 'd', 'target_port': 'text'}],
        input_order={'b': {'text': ['ab']}, 'd': {'text': ['sd']}})
    response = await canvas_client.put(url, json={'request_id': 'initial', 'expected_revision': 0, 'document': doc})
    assert response.status_code == 200, response.text
    doc = (await canvas_client.get(url)).json()['data']['document']
    doc['cards'][0]['text'] = ''
    response = await canvas_client.put(url, json={'request_id': 'missing', 'expected_revision': 1, 'document': doc})
    assert response.status_code == 200, response.text
    reopened = (await canvas_client.get(url)).json()['data']['document']
    assert reopened['cards'][1]['visible_result']['document']['segments'][0]['source'] == source
    compiled = (await canvas_client.get(url + '/cards/d/compile')).json()['data']
    assert any(issue['code'] != 'MODEL_REQUIRED' and 'run' in issue['blocks'] for issue in compiled['diagnostics']), compiled
    doc = reopened
    doc['cards'][1]['visible_result']['state'] = 'not_applicable'
    response = await canvas_client.put(url, json={'request_id': 'inactive', 'expected_revision': 2, 'document': doc})
    assert response.status_code == 200, response.text
    compiled = (await canvas_client.get(url + '/cards/d/compile')).json()['data']
    assert {item['source']['card_id'] for item in compiled['used']} == {'b'}
    assert not [issue for issue in compiled['diagnostics'] if issue['code'] != 'MODEL_REQUIRED'], compiled
    doc['cards'] = doc['cards'][1:]
    doc['edges'] = doc['edges'][1:]
    doc['input_order']['b']['text'] = []
    response = await canvas_client.put(url, json={'request_id': 'delete-source', 'expected_revision': 3, 'document': doc})
    assert response.status_code == 422 and response.json()['detail']['code'] == 'REFERENCE_IN_USE', response.text
