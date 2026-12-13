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
        {'id': 'check', 'type': 'review.check', 'name': '动作', 'check_model_id': runtime.model_id, 'acceptance_requirements': [
            hand, {'id': 'off', 'content': '已停用', 'enabled': False},
            {'id': 'empty', 'content': '  '}, {'id': 'later', 'content': '产物', 'stage': 'post'},
        ]},
        {'id': 'other', 'type': 'review.check', 'check_model_id': runtime.model_id, 'acceptance_requirements': [{**hand, 'content': '左手握伞'}]},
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
    candidates = (await client.get(url + '/cards/check/outputs')).raise_for_status().json()['data']['candidates']
    assert [(item['source']['card_id'], item['available']) for item in candidates] == [
        ('second', False), ('m', False), ('still', False), ('clip', False)]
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
            'request_id': uuid4().hex,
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
            'request_id': 'initial',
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


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['independent', 'scene'], indirect=True)
async def test_check_content_without_generation_pins_text_and_evidence(runtime, monkeypatch):
    client, url, document = runtime.client, runtime.url, runtime.document
    text = {'id': 'brief', 'type': 'content.text', 'text': '她用右手握伞。'}
    document.update(cards=[
        text, {'id': 'other', 'type': 'content.text', 'text': '未关联'},
        {'id': 'check', 'type': 'review.check', 'check_model_id': runtime.model_id,
         'acceptance_requirements': [{'id': 'hand', 'content': '右手握伞'}, {'id': 'pre', 'content': '预检', 'stage': 'pre'}]},
    ], edges=[], input_order={})
    connect_check(document, 'brief')
    await save_canvas(client, url, document, 1)
    checks = url + '/checks/check'
    candidate, = (await client.get(url + '/cards/check/outputs')).raise_for_status().json()['data']['candidates']
    assert candidate['source']['card_id'] == 'brief'
    assert candidate['token'] == '@文本1' and candidate['text'] == text['text']
    content = checks + '/contents/brief'
    calls = []

    class Provider:
        def __init__(self, **params):
            pass

        async def ainvoke(self, messages):
            observation = json.loads(messages[1].content)
            calls.append(observation['output_text'])
            requirement, = observation['requirements']
            return SimpleNamespace(content=json.dumps({'results': [{
                'item_id': requirement['item_id'], 'outcome': 'conforming', 'message': '可见握伞动作',
                'suggestion': '保留动作', 'submitted_excerpt': '握伞',
            }]}))

    monkeypatch.setattr('app.task_worker.build_langchain_chat', Provider)
    worker = TaskWorker(runtime.sessions)

    async def submit():
        preview = (await client.get(content)).raise_for_status().json()['data']
        assert preview['content']['text'] == text['text'] and 'product' not in preview
        assert [item['requirement'] for item in preview['items']] == ['右手握伞']
        return await client.post(content + '/runs', json={'request_id': uuid4().hex, 'expected_revision': preview['revision'],
            'expected_calls': preview['estimated_calls'], 'basis_hash': preview['basis']['basis_hash']})

    try:
        (await submit()).raise_for_status()
        text['text'] = '换成左手握伞。'
        await save_canvas(client, url, document, 2)
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        (await submit()).raise_for_status()
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        assert calls == ['她用右手握伞。', '换成左手握伞。']
        new, old = (await client.get(checks + '/reports')).json()['data']
        assert old['content']['card_id'] == 'brief' and not old.get('product')
        assert [row['content']['text'] for row in (old, new)] == calls
        assert old['results'][0]['submitted_excerpt'] == '握伞'
        assert not (await client.get(url + '/runtime')).json()['data']['runs']
    finally:
        worker.text_pool.shutdown(wait=False)


@pytest.mark.asyncio
async def test_empty_or_unlinked_content_cannot_run(runtime):
    client, url, doc = runtime.client, runtime.url, runtime.document
    doc.update(cards=[
        {'id': 'empty', 'type': 'content.text', 'text': '   '},
        {'id': 'other', 'type': 'content.text', 'text': '未关联'},
        {'id': 'check', 'type': 'review.check', 'check_model_id': runtime.model_id,
         'acceptance_requirements': [{'id': 'one', 'content': '可见雨伞'}]},
    ], edges=[], input_order={})
    connect_check(doc, 'empty')
    await save_canvas(client, url, doc, 1)
    checks = url + '/checks/check'
    assert (await client.get(checks + '/contents/other')).status_code == 422
    assert (await client.get(checks.replace(runtime.project_id, 'wrong') + '/contents/empty')).status_code == 404
    preview = (await client.get(checks + '/contents/empty')).raise_for_status().json()['data']
    assert preview['estimated_calls'] == 0 and '正文为空' in preview['reason']
    denied = await client.post(checks + '/contents/empty/runs', json={
        'request_id': 'denied',
        'expected_revision': 2, 'expected_calls': 0, 'basis_hash': preview['basis']['basis_hash'],
    })
    assert denied.status_code == 422
    assert not (await client.get(checks + '/reports')).json()['data']


@pytest.mark.asyncio
async def test_preserve_check_references_on_disconnect_rewire_and_delete(runtime):
    client, url, doc = runtime.client, runtime.url, runtime.document
    source = {'canvas_id': runtime.canvas_id, 'card_id': 'brief', 'port_id': 'text', 'position': 0}
    item = {'id': 'hand', 'content': '@文本1 右手握伞', 'enabled': False, 'document': {'segments': [
        {'id': 'ref', 'kind': 'reference', 'source': source}, {'id': 'words', 'kind': 'text', 'text': ' 右手握伞'}]}}
    doc.update(cards=[
        {'id': 'brief', 'type': 'content.text', 'text': '她握伞'},
        {'id': 'other', 'type': 'content.text', 'text': '她握伞'},
        {'id': 'check', 'type': 'review.check', 'check_model_id': runtime.model_id,
         'acceptance_requirements': [item]},
    ], edges=[], input_order={})
    connect_check(doc, 'brief')
    await save_canvas(client, url, doc, 1)
    doc.update(edges=[], input_order={})
    for operation in ('disconnect', 'rewire', 'delete'):
        if operation == 'rewire':
            connect_check(doc, 'other')
        if operation == 'delete':
            doc['cards'].pop(0)
        denied = await save_canvas(client, url, doc, 2, expected_status=422)
        assert denied['detail']['code'] == 'REFERENCE_IN_USE'
        assert denied['detail']['target'] == {'card_id': 'check', 'segment_id': 'ref',
                                               'path': ['acceptance_requirements', 'hand', 'document', 'segments', 'ref']}
    # 粘贴的失效位置可保留修复，但不能按同名内容或通用要求执行。
    source.update(card_id='other', position=3)
    item['enabled'] = True
    await save_canvas(client, url, doc, 2)
    check = url + '/checks/check'
    preview = (await client.get(check + '/contents/other')).raise_for_status().json()['data']
    assert preview['estimated_calls'] == 0 and not preview['items']
    assert not (await client.get(check + '/reports')).json()['data']
    assert (await client.get(url)).json()['data']['document']['cards'][-1]['acceptance_requirements'][0]['document']['segments'][0]['source'] == source
    del item['document']
    item['content'] = '右手握伞'
    doc.update(edges=[], input_order={})
    await save_canvas(client, url, doc, 3)


@pytest.mark.asyncio
async def test_unavailable_explicit_output_does_not_expand_to_input(runtime):
    client, url, doc = runtime.client, runtime.url, runtime.document
    doc['cards'].append({'id': 'check', 'type': 'review.check', 'check_model_id': runtime.model_id,
                         'acceptance_requirements': [{'id': 'missing', 'content': '@文本4 右手握伞', 'document': {'segments': [
                             {'id': 'ref', 'kind': 'reference', 'source': {'canvas_id': runtime.canvas_id,
                              'card_id': 'm', 'port_id': 'text', 'position': 3}},
                             {'id': 'body', 'kind': 'text', 'text': ' 右手握伞'},
                         ]}}]})
    doc.update(edges=[], input_order={})
    connect_check(doc, 'm')
    await save_canvas(client, url, doc, 1)
    preview = (await client.get(url + '/checks/check')).raise_for_status().json()['data']
    assert preview['estimated_calls'] == 0
    assert not any(row.get('standard') and row['availability'] == 'ready' for row in preview['items'])


@pytest.mark.asyncio
async def test_single_quality_for_selected_current_contents(runtime, monkeypatch):
    client, url, document = runtime.client, runtime.url, runtime.document
    document.update(cards=[
        {'id': 'first', 'type': 'content.text', 'text': '雨夜'},
        {'id': 'next', 'type': 'content.text', 'text': '雪天'},
        {'id': 'picture', 'type': 'content.image'},
        {'id': 'check', 'type': 'review.check', 'check_model_id': runtime.model_id},
    ], edges=[], input_order={})
    for key in ('first', 'next', 'picture'):
        connect_check(document, key, edge_id=key)
    await save_canvas(client, url, document, 1)
    endpoint = url + '/checks/check/batch'
    plan = (await client.get(endpoint + '&stage=post&quality=consistency')).raise_for_status().json()['data']
    assert [row['estimated_calls'] for row in plan] == [1, 1, 0]
    assert '适用' in plan[-1]['reason']
    assert (await client.get(endpoint + '&stage=pre&quality=consistency')).status_code == 422
    request = {'request_id': 'review', 'stage': 'post', 'quality': 'consistency',
               'keys': [row['key'] for row in plan], 'expected_calls': 2}
    assert (await client.post(endpoint + '/runs', json=request)).status_code == 409
    request['keys'].pop()
    assert (await client.post(endpoint + '/runs', json={**request, 'quality': 'artifacts'})).status_code == 409
    assert not (await client.get(url + '/checks/check/reports')).json()['data']
    calls = []

    class Provider:
        def __init__(self, **_params):
            pass

        async def ainvoke(self, messages):
            observation = json.loads(messages[1].content)
            calls.append(observation)
            requirement, = observation['requirements']
            return SimpleNamespace(content=json.dumps({'results': [{
                'item_id': requirement['item_id'], 'outcome': 'risk', 'message': '请核对天气',
                'suggestion': '确认前文', 'submitted_excerpt': observation['output_text'],
            }]}))

    monkeypatch.setattr('app.task_worker.build_langchain_chat', Provider)
    response = (await client.post(endpoint + '/runs', json=request)).raise_for_status().json()['data']
    assert len(response) == 2
    worker = TaskWorker(runtime.sessions)
    try:
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        assert sorted(call['output_text'] for call in calls) == ['雨夜', '雪天']
        assert all(call['requirements'][0]['quality_review'] for call in calls)
        assert not any(row['estimated_calls'] for row in (await client.get(endpoint + '&stage=post')).json()['data'])
    finally:
        worker.text_pool.shutdown(wait=False)
