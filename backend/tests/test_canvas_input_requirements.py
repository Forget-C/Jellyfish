"""通过编译预览、真实任务执行器和报告重开核对生成前验收。"""
import asyncio
import json
from types import SimpleNamespace

import pytest

from app.task_worker import TaskWorker
from tests.canvas_urls import canvas_params
from tests.test_generation_canvas_checks import connect_check, save_canvas
from tests.test_generation_canvas_runs import accept, runtime  # noqa: F401


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['independent', 'scene'], indirect=True)
async def test_precheck_observes_only_enabled_requirements_and_compiled_input(runtime, monkeypatch):
    client, url, doc = runtime.client, runtime.url, runtime.document
    card = doc['cards'][0]
    card['prompt']['segments'][0]['text'] = '人物左手持伞'
    shared = {'id': 'check', 'type': 'review.check', 'check_model_id': runtime.model_id, 'acceptance_requirements': [
        {'id': 'hand', 'content': '右手握伞', 'source': '原文', 'scope': '开场'},
        {'id': 'color', 'content': '伞面红色', 'enabled': False},
        {'id': 'face', 'content': '保持面部一致'},
        {'id': 'rain', 'content': '表现下雨', 'stage': 'pre', 'importance': 'advisory'},
        {'id': 'audio', 'content': '音轨清晰', 'stage': 'post'},
    ]}
    doc['cards'].extend([shared, {'id': 'unrelated', 'type': 'content.text', 'text': '无关候选'}])
    connect_check(doc, 'm')
    await save_canvas(client, url, doc, 1)
    endpoint = url + '/checks/check'

    async def preview():
        response = await client.get(endpoint, params={**canvas_params(endpoint), 'check_model_id': runtime.model_id})
        assert response.is_success, response.text
        return response.json()['data']

    ready = await preview()
    assert ready['estimated_calls'] == 1
    assert ready['basis']['input']['text'] == '人物左手持伞'
    items = {item['requirement']: item for item in ready['items'] if item['category'] == 'requirements'}
    assert set(items) == {'表现下雨', '右手握伞', '保持面部一致'}
    assert items['右手握伞']['source']['card_id'] == 'check'
    assert items['右手握伞']['standard']['scope'] == '开场'
    assert items['表现下雨']['standard']['importance'] == 'advisory'
    checks, generated = [], []

    class ControlledModel:
        def __init__(self, **_params):
            pass

        async def ainvoke(self, messages):
            body = json.loads(messages[1].content)
            checks.append(body)
            findings = {
                '表现下雨': ('risk', '缺少降雨指令', '人物'),
                '右手握伞': ('nonconforming', '正文指定左手', '左手持伞'),
                '保持面部一致': ('indeterminate', '没有面部参考', None),
            }
            results = []
            for row in body['requirements']:
                outcome, message, excerpt = findings[row['text']]
                results.append({'item_id': row['item_id'], 'outcome': outcome, 'message': message,
                                'suggestion': '请核对正文与参考', 'submitted_excerpt': excerpt})
            return SimpleNamespace(content=json.dumps({'results': results}))

        async def astream(self, messages):
            generated.append([message.content for message in messages])
            yield SimpleNamespace(content='done')

    monkeypatch.setattr('app.task_worker.build_langchain_chat', ControlledModel)
    worker = TaskWorker(runtime.sessions)

    async def tick():
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())

    try:
        response = await client.post(endpoint + '/runs', json={
            'request_id': 'initial',
            'expected_revision': 2, 'basis_hash': ready['basis']['basis_hash'],
            'check_model_id': runtime.model_id, 'expected_calls': 1,
        })
        assert response.is_success, response.text
        assert not response.json()['data']['results']
        shared['acceptance_requirements'][0]['content'] = '改用左手'
        await save_canvas(client, url, doc, 2)
        await tick()
        assert len(checks) == 1
        assert checks[0]['text'] == '人物左手持伞' and checks[0]['media'] == []
        assert checks[0]['parameters']['temperature'] == 0.3
        assert checks[0]['capability']['model_id'] == runtime.model_id
        assert all(word not in str(checks) for word in ('改用左手', '音轨清晰', '伞面红色', '无关候选', 'private-secret', 'frozen.test'))
        [report] = (await client.get(endpoint + '/reports')).json()['data']
        results = {row['item_id']: row for row in report['results']}
        hand = results[items['右手握伞']['id']]
        assert (hand['outcome'], hand['submitted_excerpt']) == ('nonconforming', '左手持伞')
        assert '不预测' in hand['boundary'] and hand['suggestion'] == '请核对正文与参考'
        assert results[items['表现下雨']['id']]['outcome'] == 'risk'
        assert results[items['保持面部一致']['id']]['outcome'] == 'indeterminate'
        assert not generated and (await client.get(url)).json()['data']['revision'] == 3
        latest = {row['id']: row for row in (await preview())['items']}
        for item in report['items']:
            if item.get('standard'):
                assert (item['input_stamp'] != latest[item['id']]['input_stamp']) == (item['requirement'] == '右手握伞')
        recheck = await client.post(endpoint + f"/reports/{report['id']}/recheck", json={
            'request_id': 'recheck',
            'item_id': items['右手握伞']['id'], 'clarification': '只核对握伞的手',
        })
        assert recheck.is_success, recheck.text
        await tick()
        assert len(checks) == 2 and [row['text'] for row in checks[1]['requirements']] == ['右手握伞']
        await accept(runtime, 'generate')
        await tick()
        assert generated == [['人物左手持伞']]
    finally:
        worker.text_pool.shutdown(wait=True)
        if worker.client:
            await worker.client.aclose()


@pytest.mark.asyncio
async def test_input_check_forged_excerpt_is_execution_failure_not_artwork_failure(runtime, monkeypatch):
    client, url, document = runtime.client, runtime.url, runtime.document
    document['cards'].append({'id': 'check', 'type': 'review.check', 'check_model_id': runtime.model_id,
                              'acceptance_requirements': [{'id': 'one', 'content': '右手握伞'}]})
    connect_check(document, 'm')
    await save_canvas(client, url, document, 1)
    path = url + '/checks/check'
    basis = (await client.get(path)).json()['data']['basis']

    class InvalidModel:
        def __init__(self, **_params):
            pass

        async def ainvoke(self, messages):
            [item] = json.loads(messages[1].content)['requirements']
            return SimpleNamespace(content=json.dumps({'results': [{
                'item_id': item['item_id'], 'outcome': 'nonconforming', 'message': '与正文冲突',
                'suggestion': '请调整正文', 'submitted_excerpt': '正文中并不存在',
            }]}))

    monkeypatch.setattr('app.task_worker.build_langchain_chat', InvalidModel)
    response = await client.post(path + '/runs', json={
        'request_id': 'forged', 'expected_revision': 2, 'basis_hash': basis['basis_hash'], 'check_model_id': runtime.model_id,
    })
    assert response.is_success, response.text
    worker = TaskWorker(runtime.sessions)
    try:
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        [report] = (await client.get(path + '/reports')).json()['data']
        assert report['executions'][0]['status'] == 'failed'
        assert report['results'] == []
    finally:
        worker.text_pool.shutdown(wait=True)
        if worker.client:
            await worker.client.aclose()


@pytest.mark.asyncio
async def test_input_check_uses_effective_video_parameters_not_omitted_preferences(runtime):
    from app.models.llm import Model, Provider

    async with runtime.sessions.begin() as db:
        db.add(Provider(id='video', name='video', provider_key='volcengine', api_key='fixture', base_url='https://video.test'))
        await db.flush()
        db.add(Model(id='video-model', name='doubao-seedance', category='video', provider_id='video'))
    target = runtime.document['cards'][0]
    target.update(id='v', type='model.video', model_id='video-model', config={'seconds': 5, 'resolution': '1080p'})
    runtime.document['cards'].append({'id': 'check', 'type': 'review.check',
                                      'acceptance_requirements': [{'id': 'length', 'content': '时长为五秒'}]})
    connect_check(runtime.document, 'v')
    await save_canvas(runtime.client, runtime.url, runtime.document, 1)
    ready = (await runtime.client.get(runtime.url + '/checks/check')).raise_for_status().json()['data']
    assert ready['basis']['parameters']['seconds'] == 5
    assert ready['basis']['parameters']['resolution'] is None
    assert ready['estimated_calls'] == 0
    assert next(item for item in ready['items'] if item.get('standard'))['availability'] == 'unavailable'


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['independent'], indirect=True)
async def test_precheck_splits_complete_requirements_at_model_capacity(runtime, monkeypatch):
    from app.models.llm import Model
    async with runtime.sessions.begin() as db:
        (await db.get(Model, runtime.model_id)).capability_profile = {'max_input_tokens': 3000}
    doc = runtime.document
    doc['cards'].append({'id': 'check', 'type': 'review.check', 'check_model_id': runtime.model_id,
                         'acceptance_requirements': [{'id': str(i), 'content': str(i) * size}
                                                      for i, size in enumerate([3000, 3000, 8000])]})
    connect_check(doc, 'm')
    await save_canvas(runtime.client, runtime.url, doc, 1)
    endpoint = runtime.url + '/checks/check'
    plan = (await runtime.client.get(endpoint)).raise_for_status().json()['data']
    assert plan['estimated_calls'] == 2, [(i['category'], i['estimated_calls'], i['reason']) for i in plan['items']]
    assert '容量' in plan['items'][-1]['reason']
    calls = []

    class Inspect:
        def __init__(self, **_params):
            pass

        async def ainvoke(self, messages):
            row, = json.loads(messages[1].content)['requirements']
            calls.append(row['field_id'])
            return SimpleNamespace(content=json.dumps({'results': [{'item_id': row['item_id'], 'outcome': 'risk',
                'message': '核对', 'suggestion': '重查'}]}))

    monkeypatch.setattr('app.task_worker.build_langchain_chat', Inspect)
    body = {'request_id': 'capacity', 'expected_revision': 2, 'basis_hash': plan['basis']['basis_hash'], 'expected_calls': 2}
    assert (await runtime.client.post(endpoint + '/runs', json={**body, 'expected_calls': 1})).status_code == 409
    (await runtime.client.post(endpoint + '/runs', json=body)).raise_for_status()
    worker = TaskWorker(runtime.sessions)
    try:
        for _ in range(2):
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
        assert sorted(calls) == ['0', '1']
    finally:
        worker.text_pool.shutdown(wait=False)
