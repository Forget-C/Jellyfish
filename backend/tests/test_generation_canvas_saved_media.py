"""Canvas save media inventory through HTTP, including fixed files and first-error order."""
from tests.canvas_urls import canvas_params, canvas_url, seed_scene_canvas
from copy import deepcopy
import pytest
from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # noqa: F401
from tests.test_generation_canvas_reference_save import reference_document, save


async def media_document(client):
    url, doc, files = await reference_document(client)
    doc['cards'].append({'id': 'copy', 'type': 'content.image', 'file_id': files[0]})
    assert (await save(client, url, doc)).status_code == 200
    return url, doc, files


async def protections(client, file_id):
    data = (await client.get('/files/' + file_id)).json()['data']
    return sorted(row['source_ref'] for row in data['usages'] if row['usage_kind'] == 'canvas_content')


@pytest.mark.asyncio
async def test_shared_fixed_file_keeps_every_usage_and_releases_only_removed_roles(canvas_client):
    client = canvas_client
    url, doc, files = await media_document(client)
    prefix = doc['id'] + ':'
    assert await protections(client, files[0]) == [prefix + part for part in ['copy', 'image', 'ref']]
    # Another canvas protects the same file independently.
    other = (await seed_scene_canvas(client, '/canvases/p', json={'name': 'other'})).json()['data']
    other_doc = {**other['document'], 'cards': [{'id': 'image', 'type': 'content.image', 'file_id': files[0]}]}
    assert (await save(client, canvas_url(f"/canvases/p/{other['id']}"), other_doc)).status_code == 200
    other_ref = other['id'] + ':image'
    doc['cards'][0]['file_id'] = files[1]
    assert (await save(client, url, doc, 1, 'replace-source')).status_code == 200
    reopened = (await client.get(url)).json()['data']['document']
    assert reopened['cards'][1]['image_binding']['file_id'] == files[0]
    assert reopened['cards'][2]['file_id'] == files[0]
    assert await protections(client, files[0]) == sorted([prefix + 'copy', prefix + 'ref', other_ref])
    assert (await client.delete('/files/' + files[0])).status_code == 409
    doc['cards'].pop()
    assert (await save(client, url, doc, 2, 'clear-copy')).status_code == 200
    assert await protections(client, files[0]) == sorted([prefix + 'ref', other_ref])
    doc['cards'][1]['image_binding'] = None
    assert (await save(client, url, doc, 3, 'clear-reference')).status_code == 200
    assert await protections(client, files[0]) == [other_ref]
    assert (await client.delete(canvas_url(f"/canvases/p/{other['id']}"), params={**canvas_params(canvas_url(f"/canvases/p/{other['id']}")), **({'expected_revision': 1})})).status_code == 200
    assert await protections(client, files[0]) == []


@pytest.mark.asyncio
@pytest.mark.parametrize('stage', ['reference', 'content'])
async def test_save_error_stage_keeps_full_diagnostic_document_revision_and_all_usages(canvas_client, stage):
    client = canvas_client
    url, doc, files = await media_document(client)
    before = (await client.get(url)).json()['data']
    old_protection = await protections(client, files[0])
    doc['name'] = 'must not persist'
    doc['cards'].append({'id': 'bad-content', 'type': 'content.video', 'file_id': 'missing'})
    if stage == 'reference':
        doc['cards'][1]['image_binding']['file_id'] = 'missing'
    response = await save(client, url, doc, 1, 'invalid')
    expected = {'reference': ('INVALID_MEDIA_FILE', 'File not found', {'card_id': 'ref'}),
        'content': ('INVALID_MEDIA_FILE', 'File not found', {'card_id': 'bad-content', 'path': ['file_id']})}[stage]
    assert response.status_code == 422, response.text
    assert response.json()['detail'] == {'code': expected[0], 'severity': 'error', 'message': expected[1], 'target': expected[2], 'blocks': ['save']}
    after = (await client.get(url)).json()['data']
    assert (after['revision'], after['document']) == (before['revision'], before['document'])
    assert await protections(client, files[0]) == old_protection
    # Failed request did not leave a receipt; the same ID can save corrected content.
    assert (await save(client, url, before['document'], 1, 'invalid')).status_code == 200


@pytest.mark.asyncio
@pytest.mark.parametrize('stage,code,status', [
    ('revision', 'REVISION_CONFLICT', 409),
    ('schema', 'INVALID_DOCUMENT', 422),
    ('identity', 'INVALID_IDENTITY', 422),
    ('card_identity', 'INVALID_CARD_IDENTITY', 422),
])
async def test_save_early_errors_precede_missing_media_and_leave_request_reusable(canvas_client, stage, code, status):
    client = canvas_client
    url, doc, files = await media_document(client)
    before = (await client.get(url)).json()['data']
    old_protection = await protections(client, files[0])
    doc['cards'].append({'id': 'missing-media', 'type': 'content.image', 'file_id': 'missing'})
    if stage == 'schema':
        doc['cards'].append({'id': 'unknown', 'type': 'unknown'})
    elif stage == 'identity':
        doc['id'] = 'another'
    elif stage == 'card_identity':
        doc['cards'].append(deepcopy(doc['cards'][0]))
    response = await save(client, url, doc, 0 if stage == 'revision' else 1, 'retry')
    assert response.status_code == status, response.text
    assert response.json()['detail']['code'] == code
    after = (await client.get(url)).json()['data']
    assert (after['revision'], after['document']) == (before['revision'], before['document'])
    assert await protections(client, files[0]) == old_protection
    assert (await save(client, url, before['document'], 1, 'retry')).status_code == 200


@pytest.mark.asyncio
async def test_shot_selection_protects_each_arrangement_after_external_card_removed(canvas_client):
    client = canvas_client
    url, doc, files = await media_document(client)
    source = {'card_id': 'copy', 'file_id': files[0]}
    first = {'position_id': 'start', 'purpose': 'start_frame', 'external_sources': [source],
             'selection': {**source, 'modality': 'image'}}
    other = {**first, 'position_id': 'key', 'purpose': 'key_frame'}
    doc['cards'].append({'id': 'shot', 'type': 'direction.shot', 'production_positions': [first],
                         'alternatives': [{'alternative_id': 'b', 'replaces': 'whole', 'production_positions': [other]}]})
    assert (await save(client, url, doc, 1, 'choose')).status_code == 200
    assert len(await protections(client, files[0])) == 5
    doc['cards'].pop(2)
    first.pop('external_sources')
    other.pop('external_sources')
    assert (await save(client, url, doc, 2, 'unlink')).status_code == 200
    assert len(await protections(client, files[0])) == 4
    other['purpose'] = 'video'
    assert (await save(client, url, doc, 3, 'reclassify')).status_code == 422
    other['purpose'] = 'key_frame'
    first.pop('selection')
    assert (await save(client, url, doc, 3, 'clear')).status_code == 200
    remaining = await protections(client, files[0])
    assert len(remaining) == 3
    for index, change in enumerate([{'file_id': files[1]}, {'run_id': 'fake'}, {'run_id': 'fake', 'position': 1}]):
        first['selection'] = {**other['selection'], **change}
        assert (await save(client, url, doc, 4, f'invalid-{index}')).status_code in (400, 422)
        assert await protections(client, files[0]) == remaining
