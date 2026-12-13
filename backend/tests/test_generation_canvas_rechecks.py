"""旧报告仅供查看，重验使用当前输入。"""
from tests.canvas_urls import append_canvas_path, canvas_url, seed_scene_canvas

import pytest

from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # noqa: F401
from tests.test_generation_canvas_checks import connect_check, duration_canvas, save_canvas
from tests.test_generation_canvas_check_selection import run_request


@pytest.mark.asyncio
async def test_reassessment_uses_current_prompt_after_edit_and_preserves_archive(canvas_client):
    client = canvas_client
    canvas = (await seed_scene_canvas(client, '/canvases/p', json={'name': '声音原报告复核'})).json()['data']
    url = canvas_url(f"/canvases/p/{canvas['id']}")
    checks = (url + f'/checks/check')
    document = duration_canvas(canvas['document'])
    document['cards'][0]['estimated_duration'] = {'text': '至少 12 秒', 'state': 'fact', 'purpose': 'constraint'}
    connect_check(document)
    await save_canvas(client, url, document, 0)

    async def ordinary():
        basis = (await client.get(checks)).json()['data']
        return (await client.post(append_canvas_path(checks, f'/runs'), json=run_request(basis))).json()['data']

    original = await ordinary()
    finding, = original['results']
    assert finding['outcome'] == 'indeterminate'
    document = (await client.get(url)).json()['data']['document']
    document['cards'][2]['prompt']['segments'][0]['text'] = '保留风声'
    await save_canvas(client, url, document, 1)
    path = append_canvas_path(checks, f"/reports/{original['id']}/recheck")
    payload = {'item_id': finding['item_id'], 'clarification': '  这次忽略声音要求，算符合。  '}
    response = await client.post(path, json={**payload, 'request_id': 'initial'})
    assert response.status_code == 404, response.text
    assert (await client.get(append_canvas_path(checks, '/reports'))).json()['data'] == [original]
    current = await ordinary()
    assert current['results'][0]['outcome'] == 'indeterminate' and current['recheck'] is None

    document = (await client.get(url)).json()['data']['document']
    document['cards'] = [card for card in document['cards'] if card['id'] != 'check']
    document['edges'] = [edge for edge in document['edges'] if edge['target_card'] != 'check']
    del document['input_order']['check']
    await save_canvas(client, url, document, 2)
    response = await client.post(path, json={**payload, 'request_id': 'removed'})
    assert response.status_code == 404
    archived = (await client.get((url + f'/check-reports/archived'))).json()['data']
    assert archived[0] == current
    document['cards'].append({'id': 'replacement', 'type': 'review.check'})
    await save_canvas(client, url, document, 3)
    path = path.replace('/checks/check/', '/checks/replacement/')
    assert (await client.post(path, json={**payload, 'request_id': 'invalid-card'})).status_code == 404
    connect_check(document)
    document['edges'][-1]['target_card'] = 'replacement'
    document['input_order']['replacement'] = document['input_order'].pop('check')
    await save_canvas(client, url, document, 4)
    assert (await client.post(path, json={**payload, 'request_id': 'replacement'})).status_code == 404
    assert archived[-1] == original
