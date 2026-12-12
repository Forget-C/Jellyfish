"""创作控制和验收要求通过公开画布 HTTP 验证。"""
from tests.canvas_urls import canvas_url, seed_scene_canvas
import pytest
from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # noqa: F401

@pytest.mark.asyncio
@pytest.mark.parametrize('kind,fields', [
    ('criterion', {'standard': '手掌与钥匙清晰可见'}),
])
async def test_guidance_cards_save_reopen_and_publish_whole_design(canvas_client, kind, fields):
    canvas = (await seed_scene_canvas(canvas_client, '/canvases/p', json={'name': '要求'})).json()['data']
    url = canvas_url(f"/canvases/p/{canvas['id']}")
    card = {'id': 'design', 'type': 'direction.' + kind, 'name': '可见动作', **{key: {'state': 'proposal', 'text': value} for key, value in fields.items()}}
    if kind == 'criterion':
        card['criterion_id'] = 'visible-hand'
    doc = canvas['document']
    doc['cards'] = [card]
    saved = await canvas_client.put(url, json={'request_id': 'save', 'expected_revision': 0, 'document': doc})
    assert saved.status_code == 200, saved.text
    payload = (await canvas_client.get(url + '/cards/design/outputs')).json()['data']['outputs'][0]['payload']
    assert payload['adoption'] == 'whole_card'
    for key, value in fields.items():
        assert payload['fields'][key]['text'] == value
        assert payload['fields'][key]['state'] == 'proposal'
    assert (await canvas_client.get(url)).json()['data']['document']['cards'][0]['name'] == '可见动作'

@pytest.mark.asyncio
async def test_acceptance_relations_publish_identity_without_copying_standard_into_design(canvas_client):
    client = canvas_client
    canvas = (await seed_scene_canvas(client, '/canvases/p', json={'name': '验收关系'})).json()['data']
    url = canvas_url(f"/canvases/p/{canvas['id']}")
    source = {'canvas_id': canvas['id'], 'card_id': 'criterion', 'port_id': 'criterion', 'position': 0, 'object_id': 'hand'}
    doc = canvas['document']
    doc.update(cards=[{'id': 'criterion', 'type': 'direction.criterion', 'criterion_id': 'hand', 'name': '手部可见', 'standard': {'state': 'fact', 'text': '秘密验收标准：五指全部可见'}}] + [
        {'id': kind, 'type': 'direction.' + kind, **({'shot_id': 's', 'name': '反应'} if kind == 'shot' else {}),
         'input_bindings': [{'id': 'criterion', 'input_port': 'acceptance_basis', 'source': source}]} for kind in ['shot']],
        edges=[{'id': kind, 'source_card': 'criterion', 'source_port': 'criterion', 'target_card': kind, 'target_port': 'acceptance_basis'} for kind in ['shot']],
        input_order={kind: {'acceptance_basis': [kind]} for kind in ['shot']})
    response = await client.put(url, json={'request_id': 'save', 'expected_revision': 0, 'document': doc})
    assert response.status_code == 200, response.text
    for kind in ['shot']:
        output = (await client.get(url + f'/cards/{kind}/outputs')).json()['data']['outputs'][0]
        assert '手部可见' in output['text'] and '秘密验收标准' not in output['text']
        assert output['payload']['acceptance_basis'] == [{'kind': 'criterion_reference', 'criterion_id': 'hand', 'name': '手部可见'}]
    # Reopening retains the linked requirement identity.
    assert (await client.get(url)).json()['data']['document']['cards'][1]['input_bindings'][0]['source']['object_id'] == 'hand'
    doc['cards'][0]['criterion_id'] = 'other'
    response = await client.put(url, json={'request_id': 'identity', 'expected_revision': 1, 'document': doc})
    assert response.status_code == 422 and response.json()['detail']['code'] == 'IMMUTABLE_CRITERION_IDENTITY'

@pytest.mark.asyncio
@pytest.mark.parametrize('case,code', [('duplicate', 'DUPLICATE_CRITERION_IDENTITY'), ('name', 'DUPLICATE_CRITERION_NAME'), ('reverse', 'INCOMPATIBLE_PORT'), ('cycle', 'GRAPH_CYCLE'), ('bad_binding', 'INVALID_REQUIREMENT_BINDING')])
async def test_requirements_reject_invalid_structure_not_free_text(canvas_client, case, code):
    canvas = (await seed_scene_canvas(canvas_client, '/canvases/p', json={'name': '约束'})).json()['data']
    url = canvas_url(f"/canvases/p/{canvas['id']}")
    doc = canvas['document']
    doc.update(cards=[{'id': 'criterion', 'type': 'direction.criterion', 'criterion_id': 'hand', 'name': '可见', 'standard': {'state': 'proposal', 'text': '任意矛盾文本均不纠错'}},
                      {'id': 'shot', 'type': 'direction.shot', 'shot_id': 'shot', 'name': '反应'}, {'id': 'model', 'type': 'model.image'}], edges=[], input_order={})
    if case in ('duplicate', 'name'):
        doc['cards'].append({'id': 'other', 'type': 'direction.criterion', 'criterion_id': 'hand' if case == 'duplicate' else 'other', 'name': '另一要求' if case == 'duplicate' else '可见'})
    if case == 'reverse':
        doc['edges'] = [{'id': 'back', 'source_card': 'criterion', 'source_port': 'criterion', 'target_card': 'shot', 'target_port': 'text'}]
        doc['input_order'] = {'shot': {'text': ['back']}}
    if case == 'cycle':
        doc['edges'] = [{'id': 'forward', 'source_card': 'criterion', 'source_port': 'criterion', 'target_card': 'model', 'target_port': 'acceptance_basis'}, {'id': 'back', 'source_card': 'model', 'source_port': 'image', 'target_card': 'criterion', 'target_port': 'image'}]
        doc['input_order'] = {'criterion': {'image': ['back']}, 'model': {'acceptance_basis': ['forward']}}
    if case == 'bad_binding':
        doc['cards'][0]['input_bindings'] = [{'id': 'bad', 'input_port': 'acceptance_basis', 'source': {'canvas_id': canvas['id'], 'card_id': 'shot', 'port_id': 'shot', 'position': 0, 'object_id': 'shot'}}]
    response = await canvas_client.put(url, json={'request_id': 'bad', 'expected_revision': 0, 'document': doc})
    assert response.status_code == 422 and response.json()['detail']['code'] == code, response.text
    assert response.json()['detail']['target']


from tests.test_generation_canvas_runs import runtime  # noqa: F401
from tests.test_generation_canvas_images import image_storage  # noqa: F401


@pytest.mark.asyncio
async def test_retired_acceptance_examples_are_rejected(canvas_client):
    client = canvas_client
    files = [(await client.post('/files/upload', data={'project_id': 'p', 'usage_kind': 'generation_upload'}, files={'file': (name, b'video', 'video/mp4')})).json()['data']['id'] for name in ['before.mp4', 'after.mp4']]
    canvas = (await seed_scene_canvas(client, '/canvases/p', json={'name': '正反例'})).json()['data']
    url = canvas_url(f"/canvases/p/{canvas['id']}")
    doc = canvas['document']
    source = {'canvas_id': canvas['id'], 'card_id': 'video', 'port_id': 'video', 'position': 0}
    doc.update(cards=[{'id': 'video', 'type': 'content.video', 'file_id': files[0]},
        {'id': 'criterion', 'type': 'direction.criterion', 'criterion_id': 'hand', 'name': '动作', 'standard': {'state': 'proposal', 'text': '动作克制'},
         'examples': [{'id': 'ex', 'source': source, 'file_id': files[0], 'purpose': 'negative', 'start_ms': 100, 'end_ms': 900}]}],
        edges=[{'id': 'e', 'source_card': 'video', 'source_port': 'video', 'target_card': 'criterion', 'target_port': 'video_example'}], input_order={'criterion': {'video_example': ['e']}})
    response = await client.put(url, json={'request_id': 'first', 'expected_revision': 0, 'document': doc})
    assert response.status_code == 422, response.text

@pytest.mark.asyncio
async def test_acceptance_reference_rename_and_delete_update_linked_designs(canvas_client):
    client = canvas_client
    canvas = (await seed_scene_canvas(client, '/canvases/p', json={'name': '要求生命周期'})).json()['data']
    url = canvas_url(f"/canvases/p/{canvas['id']}")
    doc = canvas['document']
    source = {'canvas_id': canvas['id'], 'card_id': 'criterion', 'port_id': 'criterion', 'position': 0, 'object_id': 'c'}
    doc.update(cards=[{'id': 'criterion', 'type': 'direction.criterion', 'criterion_id': 'c', 'name': '初始'}, {'id': 'shot', 'type': 'direction.shot', 'input_bindings': [{'id': 'c', 'source': source, 'input_port': 'acceptance_basis'}]}],
        edges=[{'id': 'e', 'source_card': 'criterion', 'source_port': 'criterion', 'target_card': 'shot', 'target_port': 'acceptance_basis'}], input_order={'shot': {'acceptance_basis': ['e']}})
    assert (await client.put(url, json={'request_id': 'first', 'expected_revision': 0, 'document': doc})).status_code == 200
    doc['cards'][0]['name'] = '更新名称'
    assert (await client.put(url, json={'request_id': 'rename', 'expected_revision': 1, 'document': doc})).status_code == 200
    payload = (await client.get(url + '/cards/shot/outputs')).json()['data']['outputs'][0]['payload']
    assert payload['acceptance_basis'][0]['name'] == '更新名称' and payload['acceptance_basis'][0]['criterion_id'] == 'c'
    doc['cards'] = doc['cards'][1:]
    doc.update(edges=[], input_order={})
    deleted = await client.put(url, json={'request_id': 'delete', 'expected_revision': 2, 'document': doc})
    assert deleted.status_code == 200, deleted.text
    assert not (await client.get(url)).json()['data']['document']['cards'][0]['input_bindings']
    assert not (await client.get(url + '/cards/shot/outputs')).json()['data']['outputs']


@pytest.mark.asyncio
async def test_acceptance_cancel_removes_unique_connection(canvas_client):
    client = canvas_client
    canvas = (await seed_scene_canvas(client, '/canvases/p', json={'name': '连线即关联'})).json()['data']
    url = canvas_url(f"/canvases/p/{canvas['id']}")
    doc = canvas['document']
    doc.update(cards=[{'id': 'criterion', 'type': 'direction.criterion', 'criterion_id': 'hand', 'name': '手部'},
                      {'id': 'shot', 'type': 'direction.shot', 'name': '镜头', 'input_bindings': [{'id': 'chosen', 'input_port': 'acceptance_basis', 'source': {'canvas_id': canvas['id'], 'card_id': 'criterion', 'port_id': 'criterion', 'position': 0, 'object_id': 'hand'}}]}],
        edges=[{'id': 'acceptance', 'source_card': 'criterion', 'source_port': 'criterion', 'target_card': 'shot', 'target_port': 'acceptance_basis'}],
        input_order={'shot': {'acceptance_basis': ['acceptance']}})
    assert (await client.put(url, json={'request_id': 'connect', 'expected_revision': 0, 'document': doc})).status_code == 200
    saved = (await client.get(url)).json()['data']['document']
    assert saved['cards'][1]['input_bindings'][0]['source']['object_id'] == 'hand'
    # The acceptance relation is the sole use of this connection.
    saved['cards'][1]['input_bindings'] = []
    assert (await client.put(url, json={'request_id': 'edit', 'expected_revision': 1, 'document': saved})).status_code == 200
    reopened = (await client.get(url)).json()['data']['document']
    assert not reopened['edges']
    assert not reopened['cards'][1]['input_bindings']
    reopened.update(edges=[], input_order={})
    assert (await client.put(url, json={'request_id': 'disconnect', 'expected_revision': 2, 'document': reopened})).status_code == 200
    assert not (await client.get(url)).json()['data']['document']['cards'][1]['input_bindings']


@pytest.mark.asyncio
async def test_acceptance_is_deduplicated_across_designs_and_direct_adoption(canvas_client):
    client = canvas_client
    canvas = (await seed_scene_canvas(client, '/canvases/p', json={'name': '共享要求'})).json()['data']
    url = canvas_url(f"/canvases/p/{canvas['id']}")
    source = lambda card, port: {'canvas_id': canvas['id'], 'card_id': card, 'port_id': port, 'position': 0}
    doc = canvas['document']
    doc.update(cards=[{'id': 'required', 'type': 'direction.criterion', 'criterion_id': 'required', 'name': '共享要求', 'standard': {'state': 'fact', 'text': '只出现一次的标准'}},
        {'id': 'unused', 'type': 'direction.criterion', 'criterion_id': 'unused', 'name': '未采用设计的要求', 'standard': {'state': 'fact', 'text': '不应进入模型'}},
        *[{'id': kind, 'type': 'direction.shot', 'name': kind, 'input_bindings': [{'id': 'selected', 'input_port': 'acceptance_basis', 'source': {**source('unused' if kind == 'unselected' else 'required', 'criterion'), 'object_id': 'unused' if kind == 'unselected' else 'required'}}]} for kind in ['first', 'second', 'unselected']],
        {'id': 'model', 'type': 'model.text', 'input_bindings': [{'id': kind, 'source': source(kind, 'text'), 'input_port': 'text'} for kind in ['first', 'second']]}],
        edges=[{'id': kind, 'source_card': 'unused' if kind == 'unselected' else 'required', 'source_port': 'criterion', 'target_card': kind, 'target_port': 'acceptance_basis'} for kind in ['first', 'second', 'unselected']]
        + [{'id': 'model-' + kind, 'source_card': kind, 'source_port': 'text', 'target_card': 'model', 'target_port': 'text'} for kind in ['first', 'second']],
        input_order={**{kind: {'acceptance_basis': [kind]} for kind in ['first', 'second', 'unselected']}, 'model': {'text': ['model-first', 'model-second']}})
    saved = await client.put(url, json={'request_id': 'connect', 'expected_revision': 0, 'document': doc})
    assert saved.status_code == 200, saved.text
    initial = (await client.get(url + '/cards/model/compile')).json()['data']
    assert initial['text'].count('只出现一次的标准') == 1
    assert '不应进入模型' not in initial['text']
    assert {item['source']['card_id'] for item in initial['used']} == {'first', 'second', 'required'}
    doc['cards'][-1]['prompt'] = {'segments': [{'id': 'explicit', 'kind': 'reference', 'binding_id': 'direct'}]}
    doc['cards'][-1]['input_bindings'].append({'id': 'direct', 'source': source('required', 'text'), 'input_port': 'text'})
    doc['edges'].append({'id': 'direct', 'source_card': 'required', 'source_port': 'text', 'target_card': 'model', 'target_port': 'text'})
    doc['input_order']['model']['text'].append('direct')
    assert (await client.put(url, json={'request_id': 'direct', 'expected_revision': 1, 'document': doc})).status_code == 200
    compiled = (await client.get(url + '/cards/model/compile')).json()['data']
    assert compiled['text'].count('只出现一次的标准') == 1
    # Direct model adoption still protects deletion of the requirement card.
    doc['cards'] = [card for card in doc['cards'] if card['id'] != 'required']
    doc['edges'] = [edge for edge in doc['edges'] if edge['source_card'] != 'required']
    doc['input_order']['first']['acceptance_basis'] = []
    doc['input_order']['second']['acceptance_basis'] = []
    doc['input_order']['model']['text'].remove('direct')
    denied = await client.put(url, json={'request_id': 'delete', 'expected_revision': 2, 'document': doc})
    assert denied.status_code == 422 and denied.json()['detail']['code'] == 'REFERENCE_IN_USE'


@pytest.mark.asyncio
@pytest.mark.parametrize('modality', ['image', 'video', 'text'])
async def test_linked_acceptance_carries_effective_standard_media_and_checks_capability(canvas_client, modality):
    client = canvas_client
    file_id = (await client.post('/files/upload', data={'project_id': 'p', 'usage_kind': 'generation_upload'}, files={'file': ('reference.png', b'image', 'image/png')})).json()['data']['id']
    canvas = (await seed_scene_canvas(client, '/canvases/p', json={'name': '验收素材'})).json()['data']
    url = canvas_url(f"/canvases/p/{canvas['id']}")
    source = lambda card, port: {'canvas_id': canvas['id'], 'card_id': card, 'port_id': port, 'position': 0}
    doc = canvas['document']
    standard = {'state': 'fact', 'document': {'segments': [{'id': 'image', 'kind': 'reference', 'source': source('image', 'image')}]}}
    doc.update(cards=[{'id': 'image', 'type': 'content.image', 'file_id': file_id},
        {'id': 'criterion', 'type': 'direction.criterion', 'criterion_id': 'hand', 'name': '图文标准', 'standard': standard},
        {'id': 'shot', 'type': 'direction.shot', 'name': '镜头', 'input_bindings': [{'id': 'chosen', 'input_port': 'acceptance_basis', 'source': {**source('criterion', 'criterion'), 'object_id': 'hand'}}]},
        {'id': 'model', 'type': 'model.' + modality, 'input_bindings': [{'id': 'shot', 'input_port': 'text', 'source': source('shot', 'text')}]}],
        edges=[{'id': 'media', 'source_card': 'image', 'source_port': 'image', 'target_card': 'criterion', 'target_port': 'image'},
            {'id': 'acceptance', 'source_card': 'criterion', 'source_port': 'criterion', 'target_card': 'shot', 'target_port': 'acceptance_basis'},
            {'id': 'model', 'source_card': 'shot', 'source_port': 'text', 'target_card': 'model', 'target_port': 'text'}],
        input_order={'criterion': {'image': ['media']}, 'shot': {'acceptance_basis': ['acceptance']}, 'model': {'text': ['model']}})
    saved = await client.put(url, json={'request_id': 'media', 'expected_revision': 0, 'document': doc})
    assert saved.status_code == 200, saved.text
    compiled = (await client.get(url + '/cards/model/compile')).json()['data']
    if modality == 'text':
        assert any(issue['code'] == 'DESIGN_MEDIA_CARRY_NOT_READY' for issue in compiled['diagnostics'])
    else:
        assert [item['file_id'] for item in compiled['media']] == [file_id]
        assert compiled['media'][0]['design_sources'][0]['source']['card_id'] == 'criterion'
        if modality == 'image':
            assert 'image 1' in compiled['text']
        else:
            assert any(issue['code'] == 'DESIGN_MEDIA_PURPOSE_REQUIRED' for issue in compiled['diagnostics'])
    standard['state'] = 'not_applicable'
    assert (await client.put(url, json={'request_id': 'inactive', 'expected_revision': 1, 'document': doc})).status_code == 200
    inactive = (await client.get(url + '/cards/model/compile')).json()['data']
    assert not inactive['media']
    assert not any(issue['code'] in ('DESIGN_MEDIA_CARRY_NOT_READY', 'DESIGN_MEDIA_PURPOSE_REQUIRED') for issue in inactive['diagnostics'])


@pytest.mark.asyncio
async def test_unavailable_asset_identity_in_design_dependency_blocks_compile(canvas_client):
    canvas = (await seed_scene_canvas(canvas_client, '/canvases/p', json={'name': '资产依赖'})).json()['data']
    url = canvas_url(f"/canvases/p/{canvas['id']}")
    source = {'canvas_id': canvas['id'], 'card_id': 'actor', 'port_id': 'object', 'position': 0, 'object_id': 'actor'}
    doc = canvas['document']
    doc.update(cards=[{'id': 'actor', 'type': 'reference.character', 'name': '甲', 'object_id': 'actor'},
        {'id': 'camera', 'type': 'direction.shot', 'visible_result': {'state': 'fact', 'text': '低角度'},
         'input_bindings': [{'id': 'actor-use', 'input_port': 'participant', 'source': source}]},
        {'id': 'model', 'type': 'model.text', 'input_bindings': [{'id': 'camera', 'input_port': 'text', 'source': {'canvas_id': canvas['id'], 'card_id': 'camera', 'port_id': 'text', 'position': 0}}]}],
        edges=[{'id': 'actor-use', 'source_card': 'actor', 'source_port': 'object', 'target_card': 'camera', 'target_port': 'participant'},
            {'id': 'camera-use', 'source_card': 'camera', 'source_port': 'text', 'target_card': 'model', 'target_port': 'text'}],
        input_order={'camera': {'participant': ['actor-use']}, 'model': {'text': ['camera-use']}})
    assert (await canvas_client.put(url, json={'request_id': 'initial', 'expected_revision': 0, 'document': doc})).status_code == 200
    doc['cards'][0]['name'] = ''
    saved = await canvas_client.put(url, json={'request_id': 'incomplete', 'expected_revision': 1, 'document': doc})
    assert saved.status_code == 200, saved.text
    compiled = (await canvas_client.get(url + '/cards/model/compile')).json()['data']
    assert not compiled['can_run']
    assert 'OUTPUT_MISSING' in {issue['code'] for issue in compiled['diagnostics']}

@pytest.mark.asyncio
async def test_acceptance_connection_directly_adopts_and_disconnects(canvas_client):
    canvas = (await seed_scene_canvas(canvas_client, '/canvases/p', json={'name': '直接验收'})).json()['data']
    url = canvas_url(f"/canvases/p/{canvas['id']}")
    doc = canvas['document']
    doc.update(cards=[{'id': 'criterion', 'type': 'direction.criterion', 'criterion_id': 'rule', 'name': '可见', 'standard': {'text': '手部可见', 'authorship': 'user'}},
                      {'id': 'shot', 'type': 'direction.shot', 'name': '动作'}],
        edges=[{'id': 'source', 'source_card': 'criterion', 'source_port': 'criterion', 'target_card': 'shot', 'target_port': 'acceptance_basis'}],
        input_order={'shot': {'acceptance_basis': ['source']}})
    saved = await canvas_client.put(url, json={'request_id': 'connect', 'expected_revision': 0, 'document': doc})
    assert saved.status_code == 200, saved.text
    current = (await canvas_client.get(url)).json()['data']['document']
    assert len(current['edges']) == 1
    assert current['cards'][1]['input_bindings'][0]['input_port'] == 'acceptance_basis'
    current['edges'] = []
    current['input_order'] = {}
    saved = await canvas_client.put(url, json={'request_id': 'disconnect', 'expected_revision': 1, 'document': current})
    assert saved.status_code == 200, saved.text
    assert not (await canvas_client.get(url)).json()['data']['document']['cards'][1]['input_bindings']


@pytest.mark.asyncio
async def test_design_field_authorship_roundtrip_preserves_extraction_and_simplifies_user_output(canvas_client):
    """来源类别决定展示与输出标签；未标记历史字段仍保持原语义。"""
    canvas = (await seed_scene_canvas(canvas_client, '/canvases/p', json={'name': '字段来源'})).json()['data']
    url = canvas_url(f"/canvases/p/{canvas['id']}")
    document = canvas['document']
    document['cards'] = [{'id': 'design', 'type': 'direction.shot',
        'narrative_role': {'text': '先呈现反应', 'state': 'fact', 'purpose': 'design', 'authorship': 'user'},
        'visible_result': {'text': '保留原文参考', 'state': 'proposal', 'purpose': 'background', 'source_locator': '第三章第2段', 'authorship': 'model'},
        'estimated_duration': {'text': '历史预计时长', 'state': 'fact', 'purpose': 'constraint'}}]
    response = await canvas_client.put(url, json={'request_id': 'save', 'expected_revision': 0, 'document': document})
    assert response.status_code == 200, response.text
    reopened = (await canvas_client.get(url)).json()['data']['document']['cards'][0]
    assert reopened['narrative_role']['authorship'] == 'user'
    assert reopened['visible_result']['authorship'] == 'model'
    assert 'authorship' not in reopened['estimated_duration']
    output = (await canvas_client.get(url + '/cards/design/outputs')).json()['data']['outputs'][0]['text']
    assert '叙事作用：先呈现反应' in output
    assert '设计 / 叙事作用 [事实]' not in output
    assert '背景 / 可见结果 [提议]：保留原文参考（来源：第三章第2段）' in output
    assert '约束 / 预计时长 [事实]：历史预计时长' in output


@pytest.mark.asyncio
async def test_user_design_values_normalize_stale_metadata_and_invalid_authorship_is_rejected(canvas_client):
    """用户设定不能因旧状态停用，清空内容恢复未填写。"""
    canvas = (await seed_scene_canvas(canvas_client, '/canvases/p', json={'name': '用户设定'})).json()['data']
    url = canvas_url(f"/canvases/p/{canvas['id']}")
    document = canvas['document']
    document['cards'] = [{'id': 'design', 'type': 'direction.shot',
        'narrative_role': {'text': '必须先呈现反应', 'authorship': 'user', 'state': 'not_applicable', 'purpose': 'background', 'source_locator': '旧来源'},
        'estimated_duration': {'text': '', 'authorship': 'user', 'state': 'absent', 'source_locator': '旧来源'}}]
    response = await canvas_client.put(url, json={'request_id': 'save', 'expected_revision': 0, 'document': document})
    assert response.status_code == 200, response.text
    card = (await canvas_client.get(url)).json()['data']['document']['cards'][0]
    assert card['narrative_role']['state'] == 'fact'
    assert card['narrative_role']['purpose'] == 'design'
    assert card['narrative_role']['source_locator'] == ''
    assert card['estimated_duration']['state'] == 'empty'
    assert card['estimated_duration']['source_locator'] == ''
    document['cards'][0]['narrative_role']['authorship'] = 'inferred'
    response = await canvas_client.put(url, json={'request_id': 'invalid', 'expected_revision': 1, 'document': document})
    assert response.status_code == 422
    document['cards'][0]['narrative_role'].update(authorship='model', metadata_fields=['text'])
    response = await canvas_client.put(url, json={'request_id': 'invalid-metadata', 'expected_revision': 1, 'document': document})
    assert response.status_code == 422


@pytest.mark.asyncio
async def test_extracted_field_preserves_missing_metadata_across_reopen(canvas_client):
    """提取未提供的元信息不因契约默认值被伪装为已提取。"""
    canvas = (await seed_scene_canvas(canvas_client, '/canvases/p', json={'name': '缺失元信息'})).json()['data']
    url = canvas_url(f"/canvases/p/{canvas['id']}")
    document = canvas['document']
    document['cards'] = [{'id': 'design', 'type': 'direction.shot',
        'narrative_role': {'authorship': 'model'},
        'visible_result': {'authorship': 'model', 'state': 'absent'}}]
    saved = await canvas_client.put(url, json={'request_id': 'save', 'expected_revision': 0, 'document': document})
    assert saved.status_code == 200, saved.text
    reopened = (await canvas_client.get(url)).json()['data']
    card = reopened['document']['cards'][0]
    assert card['narrative_role']['metadata_fields'] == []
    assert card['visible_result']['metadata_fields'] == ['state']
    again = await canvas_client.put(url, json={'request_id': 'again', 'expected_revision': 1, 'document': reopened['document']})
    assert again.status_code == 200, again.text
    card = (await canvas_client.get(url)).json()['data']['document']['cards'][0]
    assert card['narrative_role']['metadata_fields'] == []
    assert card['visible_result']['metadata_fields'] == ['state']


@pytest.mark.asyncio
@pytest.mark.parametrize('state', ['fact', 'not_applicable'])
async def test_store_reads_legacy_acceptance_field_references_without_rewriting(canvas_client, canvas_file_store, state):
    from app.models.generation_canvas import GenerationCanvas
    canvas = (await seed_scene_canvas(canvas_client, '/canvases/p', json={'name': '清理旧引用'})).json()['data']
    url = canvas_url(f"/canvases/p/{canvas['id']}")
    doc = canvas['document']
    doc.update(cards=[{'id': 'criterion', 'type': 'direction.criterion', 'criterion_id': 'rule', 'name': '可见'},
        {'id': 'shot', 'type': 'direction.shot', 'visible_result': {'state': state, 'purpose': 'background', 'source_locator': '旧定位', 'document': {'segments': [{'id': 'ref', 'kind': 'reference', 'source': {'canvas_id': canvas['id'], 'card_id': 'criterion', 'port_id': 'text', 'position': 0}}]}}}],
        edges=[{'id': 'old', 'source_card': 'criterion', 'source_port': 'text', 'target_card': 'shot', 'target_port': 'text'}], input_order={'shot': {'text': ['old']}})
    async with canvas_file_store['sessions'].begin() as db:
        row = await db.get(GenerationCanvas, canvas['id'])
        row.document = doc
    from copy import deepcopy
    from app.services.generation_canvas.store import CanvasStore
    async with canvas_file_store['sessions']() as db:
        row = await db.get(GenerationCanvas, canvas['id'])
        before = (deepcopy(row.document), deepcopy(row.card_types), row.revision)
        store = CanvasStore(db, 'p')
        await store.get(canvas['id'])
        await store.get(canvas['id'])
        await store.list()
        await db.refresh(row)
        assert (row.document, row.card_types, row.revision) == before
        assert not db.dirty

@pytest.mark.asyncio
@pytest.mark.parametrize('bad', ['edge', 'segment', 'source', 'text', 'order'])
async def test_invalid_acceptance_document_is_rejected(canvas_client, bad):
    canvas = (await seed_scene_canvas(canvas_client, '/canvases/p', json={'name': '异常结构'})).json()['data']
    doc = canvas['document']
    doc['cards'] = [{'id': 'criterion', 'type': 'direction.criterion', 'name': '可见'}]
    if bad == 'edge':
        doc['edges'] = [None]
    elif bad == 'order':
        doc['input_order'] = {'criterion': {'text': [[]]}}
    elif bad == 'segment':
        doc['cards'][0]['standard'] = {'document': {'segments': [None]}}
    else:
        ref = {'id': 'ref', 'kind': 'reference', 'source': {'canvas_id': canvas['id'], 'card_id': [] if bad == 'source' else 'criterion', 'port_id': 'text', 'position': 0}}
        doc['cards'][0]['standard'] = {'document': {'segments': [ref, {'id': 'text', 'kind': 'text', 'text': 7}]}}

    response = await canvas_client.put(canvas_url(f"/canvases/p/{canvas['id']}"), json={'request_id': 'invalid', 'expected_revision': 0, 'document': doc})
    assert response.status_code == 422, response.text


@pytest.mark.asyncio
@pytest.mark.parametrize('phase', ['调色完成后', 'video', 'constructor', '__proto__', None, ''])
async def test_scope_keeps_custom_and_legacy_stage_without_implicit_defaults(canvas_client, phase):
    canvas = (await seed_scene_canvas(canvas_client, '/canvases/p', json={'name': '限制说明'})).json()['data']
    url = canvas_url(f"/canvases/p/{canvas['id']}")
    doc = canvas['document']
    scope = {'description': '仅右手区域', 'phase': phase, 'condition': '钥匙出现时'}
    doc['cards'] = [{'id': 'criterion', 'type': 'direction.criterion', 'name': '手部', 'standard': {'text': '清晰可见', 'authorship': 'user'}, 'scope': scope}]
    saved = await canvas_client.put(url, json={'request_id': 'scope', 'expected_revision': 0, 'document': doc})
    assert saved.status_code == 200, saved.text
    reopened = (await canvas_client.get(url)).json()['data']['document']
    assert reopened['cards'][0]['scope'] == scope
    outputs = (await canvas_client.get(url + '/cards/criterion/outputs')).json()['data']['outputs']
    assert '仅右手区域' in outputs[0]['text'] and '钥匙出现时' in outputs[0]['text']
    assert ('制作阶段：' in outputs[0]['text']) == bool(phase)
    if phase:
        assert phase in outputs[0]['text']
