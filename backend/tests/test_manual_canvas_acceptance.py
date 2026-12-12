"""验收卡通过公开画布接口核对生成输入，只有手动受理才执行。"""
import asyncio
import json
from types import SimpleNamespace
from uuid import uuid4

import pytest

from app.task_worker import TaskWorker
from tests.canvas_urls import canvas_params, canvas_url
from tests.test_generation_canvas_checks import connect_check, save_canvas
from tests.test_generation_canvas_runs import runtime  # noqa: F401


@pytest.mark.asyncio
@pytest.mark.parametrize(('runtime', 'chapter'), [('independent', False), ('scene', False), ('scene', True)],
                         indirect=['runtime'], ids=['free', 'scene', 'chapter'])
async def test_check_own_requirements_before_generation(runtime, chapter, monkeypatch):
    client, url, document = runtime.client, runtime.url, runtime.document
    if chapter:
        from app.api.v1.routes.studio.chapters import router as chapters_router
        runtime.app.include_router(chapters_router, prefix='/chapters')
        project = runtime.project_id
        (await client.post('/chapters', json={'id': 'chapter', 'project_id': project, 'title': '落日',
                                             'index': 1, 'raw_text': '她关上门。'})).raise_for_status()
        canvas = (await client.post('/chapters/chapter/canvases',
                                    params={'project_id': project, 'request_id': str(uuid4())})).raise_for_status().json()['data']
        url = canvas_url(f"/canvases/{project}/{canvas['id']}")
        canvas['document'].setdefault('cards', []).extend(document['cards'])
        document = canvas['document']
        await save_canvas(client, url, document, canvas['revision'])
    before = (await client.post(url + '/precheck', json={'card_id': 'm'})).json()['data']
    hand = {'id': 'hand', 'content': '右手握伞', 'stage': 'pre', 'importance': 'advisory', 'enabled': True}
    document['cards'].extend([
        {'id': 'check', 'type': 'review.check', 'name': '动作', 'acceptance_requirements': [
            hand, {'id': 'off', 'content': '已停用', 'enabled': False},
            {'id': 'empty', 'content': '  '}, {'id': 'later', 'content': '产物', 'stage': 'post'},
        ]},
        {'id': 'other', 'type': 'review.check', 'acceptance_requirements': [{**hand, 'content': '左手握伞'}]},
    ])
    document.update(edges=[], input_order={})
    document['cards'].extend([
        {'id': 'second', 'type': 'model.text', 'model_id': runtime.model_id,
         'prompt': {'segments': [{'id': 'body', 'kind': 'text', 'text': 'Second prompt'}]}},
        {'id': 'still', 'type': 'model.image', 'config': {'count': 4}},
        {'id': 'clip', 'type': 'model.video'},
    ])
    for source in ('second', 'm', 'still', 'clip'):
        connect_check(document, source, edge_id=source)
    document['edges'].append({**document['edges'][1], 'id': 'also', 'target_card': 'other'})
    document['input_order']['other'] = {'check_basis': ['also']}
    await save_canvas(client, url, document, before['revision'])
    reopened = (await client.get(url)).json()['data']['document']
    assert {(edge['source_card'], edge['target_card']) for edge in reopened['edges']} == {
        ('m', 'check'), ('second', 'check'), ('still', 'check'), ('clip', 'check'), ('m', 'other')}
    saved = next(card for card in reopened['cards'] if card['id'] == 'check')
    assert saved['name'] == '动作'
    assert hand.items() <= saved['acceptance_requirements'][0].items()
    checks = url + '/checks/check'
    after = (await client.post(url + '/precheck', json={'card_id': 'm'})).json()['data']
    assert after['can_run'] and after['input']['text'] == before['input']['text'] == 'Frozen prompt'

    async def inspect(check_id, target):
        return await client.get(url + '/checks/' + check_id, params={
            **canvas_params(url), 'check_model_id': runtime.model_id, 'target_card_id': target})

    preview = (await inspect('check', 'm')).raise_for_status().json()['data']
    assert preview['basis']['target_card_id'] == 'm'
    second = (await inspect('check', 'second')).raise_for_status().json()['data']
    assert second['basis']['input']['text'] == 'Second prompt'
    other = (await inspect('other', 'm')).raise_for_status().json()['data']
    assert [row['requirement'] for row in other['items'] if row.get('standard')] == ['左手握伞']
    assert (await inspect('other', 'second')).status_code == 422
    assert (await client.get(checks)).json()['data']['basis'] is None
    basis = preview['basis']
    for target, status in [('unknown', 422), ('second', 409), (None, 422)]:
        response = await client.post(checks + '/runs', json={
            'target_card_id': target, 'expected_revision': basis['revision'], 'basis_hash': basis['basis_hash']})
        assert response.status_code == status, response.text
    assert basis['input'] == after['input']
    assert basis['parameters']['temperature'] == 0.3
    item, = [row for row in preview['items'] if row.get('standard')]
    assert item['requirement'] == '右手握伞' and item['source']['card_id'] == 'check'
    assert preview['estimated_calls'] == 1
    assert (await client.get(checks + '/reports')).json()['data'] == []
    calls = []

    class Provider:
        def __init__(self, **params):
            pass

        async def ainvoke(self, messages):
            calls.append(json.loads(messages[1].content))
            return SimpleNamespace(content=json.dumps({'results': [{
                'item_id': item['id'], 'outcome': 'risk', 'message': '未指定持伞动作',
                'suggestion': '补充手部动作', 'submitted_excerpt': 'Frozen prompt',
            }]}))

    monkeypatch.setattr('app.task_worker.build_langchain_chat', Provider)
    worker = TaskWorker(runtime.sessions)
    try:
        await worker.tick()
        assert not worker.jobs
        accepted = (await client.post(checks + '/runs', json={
            'target_card_id': 'm',
            'expected_revision': basis['revision'], 'basis_hash': basis['basis_hash'],
            'expected_calls': 1, 'check_model_id': runtime.model_id,
        })).raise_for_status().json()['data']
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        observation, = calls
        assert observation['text'] == 'Frozen prompt'
        assert observation['parameters'] == basis['parameters']
        assert observation['capability']['input_ports'] == basis['capability']['input_ports']
        assert [row['text'] for row in observation['requirements']] == ['右手握伞']
        report, = (await client.get(checks + '/reports')).json()['data']
        assert report['id'] == accepted['id'] and report['check_model_id'] == runtime.model_id
        shared, = (await client.get(url + '/checks/other/reports')).json()['data']
        assert shared['id'] == accepted['id']
        result = next(row for row in report['results'] if row['item_id'] == item['id'])
        assert result['outcome'] == 'risk' and result['submitted_excerpt'] == 'Frozen prompt'
        assert (await client.get(url)).json()['data']['document'] == reopened
        document['edges'] = [edge for edge in document['edges'] if edge['id'] != 'm']
        document['input_order']['check']['check_basis'].remove('m')
        await save_canvas(client, url, document, basis['revision'])
        assert (await inspect('check', 'm')).status_code == 422
        assert (await inspect('other', 'm')).json()['data']['basis']['input']['text'] == 'Frozen prompt'
        assert (await inspect('check', 'second')).json()['data']['basis']['input']['text'] == 'Second prompt'
        assert len(calls) == 1
    finally:
        worker.text_pool.shutdown(wait=False)
