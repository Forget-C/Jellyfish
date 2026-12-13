"""Model checks through the saved canvas API, task admission and real Worker."""
from uuid import uuid4
from tests.canvas_urls import append_canvas_path
import asyncio
import json
from types import SimpleNamespace

import pytest

from app.models.llm import Model, Provider
from app.task_worker import TaskWorker
from tests.test_generation_canvas_checks import connect_check, duration_canvas, save_canvas
from tests.test_generation_canvas_runs import runtime  # noqa: F401


@pytest.mark.asyncio
async def test_check_model_uses_frozen_item_inputs_and_preserves_partial_results(runtime, monkeypatch):
    client, url = runtime.client, runtime.url
    checks = (url + f'/checks/check')
    document = duration_canvas(runtime.document)
    document['cards'][0].update(
        visible_result={'text': '关门但不关灯', 'state': 'fact', 'purpose': 'constraint'},
        narrative_role={'text': '保持灯光', 'state': 'fact', 'purpose': 'constraint'},
    )
    document['cards'][2]['prompt'] = {'segments': [{'id': 'prompt', 'kind': 'text', 'text': '保留室内光线和雨声'}]}
    document['cards'][3]['enabled_categories'] = ['P01', 'P08']
    connect_check(document)
    await save_canvas(client, url, document, 1)
    calls = []

    async def preview():
        response = await client.get(checks)
        assert response.status_code == 200, response.text
        return response.json()['data']

    async def run(basis, item_id=None):
        response = await client.post(append_canvas_path(checks, f'/runs'), json={
            'request_id': uuid4().hex,
            'expected_revision': basis['revision'], 'basis_hash': basis['basis_hash'], 'item_id': item_id,
        })
        assert response.status_code == 200, response.text
        return response.json()['data']

    async def history():
        response = await client.get(append_canvas_path(checks, f'/reports'))
        assert response.status_code == 200, response.text
        for secret in ('private-secret', 'changed-secret', 'frozen.test', 'changed.test', 'execution_config'):
            assert secret not in response.text
        return response.json()['data']

    before = await preview()
    semantic = [item for item in before['items'] if item['category'] == 'P01']
    assert {item['field_id'] for item in semantic} == {'estimated_duration', 'visible_result', 'narrative_role'}
    assert all(item['availability'] == 'unavailable' and '检查模型' in item['reason'] for item in semantic)
    rules = await run(before['basis'])
    assert len(rules['results']) == 1
    assert len([item for item in rules['omitted'] if item['status'] == 'unavailable']) == 3

    document = (await client.get(url)).json()['data']['document']
    async with runtime.sessions.begin() as db:
        db.add(Model(id='image-check', name='image-check', provider_id=runtime.provider_id, category='image'))
    document['cards'][3]['check_model_id'] = 'image-check'
    await save_canvas(client, url, document, 2)
    unsupported = await preview()
    assert all('不支持文字检查' in item['reason'] for item in unsupported['items'] if item['category'] == 'P01')
    assert len((await run(unsupported['basis']))['results']) == 1

    document = (await client.get(url)).json()['data']['document']
    document['cards'][3]['check_model_id'] = runtime.model_id
    await save_canvas(client, url, document, 3)
    available = await preview()
    accepted = await run(available['basis'])
    assert accepted['check_model_id'] == runtime.model_id
    assert len(accepted['results']) == 1
    assert {item['status'] for item in accepted['executions']} == {'queued'}
    assert set(accepted['enabled_item_ids']) == {item['id'] for item in accepted['items']}
    assert all(item['input_stamp'] for item in accepted['items'])
    assert not calls

    document = (await client.get(url)).json()['data']['document']
    document['cards'][0]['visible_result']['text'] = '已修改的内容'
    await save_canvas(client, url, document, 4)
    latest = {item['id']: item for item in (await preview())['items']}
    for item in accepted['items']:
        assert latest[item['id']]['input_stamp'] != item['input_stamp']
    async with runtime.sessions.begin() as db:
        model = await db.get(Model, runtime.model_id)
        model.params = {'temperature': 0.9}
        provider = await db.get(Provider, runtime.provider_id)
        provider.api_key = 'changed-secret'

    class FakeModel:
        def __init__(self, **params):
            self.params = params

        async def ainvoke(self, messages):
            body = json.loads(messages[1].content)
            calls.append((self.params, body))
            await history()
            field = body['requirement']['field_id']
            if field == 'visible_result' and self.params['model'] == 'changed-model':
                raise TimeoutError('response private diagnostic')
            if field == 'estimated_duration' and self.params['model'] == 'frozen-model':
                return SimpleNamespace(content='invalid response')
            snippet = '保留室内光线' if self.params['model'] == 'frozen-model' else '未找到的片段'
            if data := body.get('recheck'):
                snippet = data['clarification']
            return SimpleNamespace(content=json.dumps({
                'outcome': 'risk', 'message': '灯光要求仅部分体现', 'submitted_excerpt': snippet,
            }))

    monkeypatch.setattr('app.task_worker.build_langchain_chat', FakeModel)
    worker = TaskWorker(runtime.sessions)
    try:
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        finished = (await history())[0]
        assert finished['id'] == accepted['id']
        assert {item['status'] for item in finished['executions']} == {'failed', 'succeeded'}
        assert len(finished['results']) == 3
        assert len(calls) == 3
        for params, body in calls:
            assert params['model'] == 'frozen-model' and params['temperature'] == 0.3
            assert params['api_key'] == 'changed-secret' and params['max_retries'] == 0
            assert '已修改的内容' not in body['submitted_text']
            if body['requirement']['field_id'] == 'narrative_role':
                assert '保持灯光' in body['submitted_text']
            assert '30 秒' not in body['submitted_text']
        result = next(item for item in finished['results'] if item['outcome'] == 'risk' and item.get('submitted_excerpt'))
        assert result['submitted_excerpt'] == '保留室内光线'
        failed = next(item for item in finished['executions'] if item['status'] == 'failed')
        async with runtime.sessions.begin() as db:
            (await db.get(Model, runtime.model_id)).name = 'changed-model'
        retry = await run((await preview())['basis'], failed['item_id'])
        assert retry['id'] != finished['id'] and retry['scope'] == 'item'
        assert [item['id'] for item in retry['items']] == [failed['item_id']]
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        newest, original, *_ = await history()
        assert original == finished
        assert newest['results'][0]['outcome'] == 'indeterminate'
        assert len(calls) == 4
        assert calls[-1][0]['model'] == 'changed-model'
        visible_result = next(item for item in available['items'] if item['field_id'] == 'visible_result')
        await run((await preview())['basis'], visible_result['id'])
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        timed_out = (await history())[0]
        assert timed_out['results'] == []
        assert timed_out['executions'][0]['reason'] == '任务执行超时'
        assert len(calls) == 5

        original_result = next(row for row in finished['results'] if row['item_id'] == visible_result['id'])
        async with runtime.sessions.begin() as db:
            (await db.get(Model, runtime.model_id)).name = 'frozen-model'
        path = append_canvas_path(checks, f"/reports/{finished['id']}/recheck")
        response = await client.post(path, json={'request_id': uuid4().hex, 'item_id': visible_result['id'], 'clarification': '实际房间已经全黑'})
        assert response.status_code == 200, response.text
        rechecked = response.json()['data']
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        latest = (await history())[0]
        assert latest['id'] == rechecked['id'] and latest['basis'] == finished['basis']
        assert latest['results'][0]['outcome'] == 'indeterminate'
        assert latest['recheck']['original_result'] == original_result
        params, body = calls[-1]
        assert params['model'] == 'frozen-model' and params['api_key'] == 'changed-secret'
        assert body['recheck']['original_result'] == original_result
        assert body['requirement']['text'] == '关门但不关灯' and '已修改的内容' not in body['submitted_text']

        async with runtime.sessions.begin() as db:
            (await db.get(Model, runtime.model_id)).name = 'changed-model'
        await run((await preview())['basis'], failed['item_id'])
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        assert len(calls) == 7
        assert 'recheck' not in calls[-1][1] and calls[-1][0]['model'] == 'changed-model'
        assert next(row for row in await history() if row['id'] == finished['id']) == finished
    finally:
        worker.text_pool.shutdown(wait=False)


@pytest.mark.parametrize('state', ['proposal', 'undecided'])
@pytest.mark.asyncio
async def test_adoption_check_does_not_enforce_tentative_content(runtime, monkeypatch, state):
    from tests.test_generation_canvas_check_consistency import check_category, save_requirements

    def text_provider(monkeypatch, answer):
        class Provider:
            def __init__(self, **_params):
                pass

            async def ainvoke(self, messages):
                return SimpleNamespace(content=json.dumps(answer(json.loads(messages[1].content))))
        monkeypatch.setattr('app.task_worker.build_langchain_chat', Provider)

    statement = '可考虑让红伞留在门边'
    checks = await save_requirements(runtime, [{'id': 'shot', 'type': 'direction.shot',
        'visible_result': {'text': statement, 'state': state}}])
    text_provider(monkeypatch, lambda body: {
        'outcome': 'nonconforming', 'message': '未明确要求采用提议', 'submitted_excerpt': body['requirement']['text'],
    })
    result = await check_category(runtime, checks, 'P01')
    assert result['outcome'] == 'risk' and result['submitted_excerpt'] == statement


@pytest.mark.asyncio
async def test_check_and_recheck_use_current_key_and_original_report_basis(runtime):
    import httpx

    from tests.test_generation_canvas_check_consistency import save_requirements

    scope = {'phase': '正式拍摄', 'description': '进门后五秒', 'condition': '门保持打开'}
    checks = await save_requirements(runtime, [
        {'id': 'camera', 'type': 'direction.shot', 'scope': scope,
         'visible_result': {'text': '固定机位，不移动', 'state': 'fact'}},
        {'id': 'movement', 'type': 'direction.shot', 'scope': scope,
         'visible_result': {'text': '机位持续绕人物移动', 'state': 'fact'}},
    ])
    client = runtime.client
    preview = (await client.get(checks)).json()['data']
    item = next(item for item in preview['items'] if item['category'] == 'P02')
    accepted = await client.post(append_canvas_path(checks, '/runs'), json={
        'request_id': uuid4().hex,
        'expected_revision': preview['basis']['revision'], 'basis_hash': preview['basis']['basis_hash'],
        'item_id': item['id'],
    })
    assert accepted.status_code == 200, accepted.text
    async with runtime.sessions.begin() as db:
        (await db.get(Provider, runtime.provider_id)).api_key = 'check-rotated'
        (await db.get(Model, runtime.model_id)).params = {'temperature': 0.9}
    calls = []

    def provider(request):
        payload = json.loads(request.content)
        calls.append((request.headers['Authorization'], payload))
        return httpx.Response(200, json={'choices': [{'index': 0, 'finish_reason': 'stop',
            'message': {'role': 'assistant', 'content': json.dumps({
                'outcome': 'nonconforming', 'message': '固定机位与绕行冲突',
                'left': {'index': 0, 'excerpt': '固定机位，不移动'},
                'right': {'index': 1, 'excerpt': '机位持续绕人物移动'},
            })}}]})

    async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as transport:
        worker = TaskWorker(runtime.sessions, client=transport)
        try:
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
            original = (await client.get(append_canvas_path(checks, '/reports'))).json()['data'][0]
            assert original['results'][0]['outcome'] == 'nonconforming', original
            reviewed = await client.post(append_canvas_path(checks, f"/reports/{original['id']}/recheck"), json={
                'request_id': uuid4().hex,
                'item_id': item['id'], 'clarification': '再核对机位',
            })
            assert reviewed.status_code == 200, reviewed.text
            async with runtime.sessions.begin() as db:
                (await db.get(Provider, runtime.provider_id)).api_key = 'recheck-rotated'
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
        finally:
            worker.text_pool.shutdown(wait=True)
    latest, unchanged = (await client.get(append_canvas_path(checks, '/reports'))).json()['data']
    assert unchanged == original and latest['basis'] == original['basis']
    assert latest['results'] == original['results']
    assert [key for key, _ in calls] == ['Bearer check-rotated', 'Bearer recheck-rotated']
    assert [body['temperature'] for _, body in calls] == [0.3, 0.3]
    async with runtime.sessions() as db:
        from sqlalchemy import select
        from app.models.task import Task

        snapshots = list(await db.scalars(select(Task.input_snapshot).where(Task.kind == 'canvas_check')))
    assert len(snapshots) == 2
    assert not any(secret in str(snapshots) for secret in ('private-secret', 'check-rotated', 'recheck-rotated'))


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['app-handler'], indirect=True)
async def test_independent_check_default_and_saved_selection(runtime, monkeypatch):
    client, settings = runtime.client, '/api/v1/llm/model-settings'
    async with runtime.sessions.begin() as db:
        db.add_all([
            Model(id='check', name='review', category='text', provider_id=runtime.provider_id),
            Model(id='no-text', name='voice', category='text', provider_id=runtime.provider_id,
                  capability_profile={'text_outputs': False}),
        ])
    assert (await client.put(settings, json={'default_check_model_id': 'missing'})).status_code == 422
    saved = await client.put(settings, json={'default_check_model_id': 'check'})
    assert saved.json()['data']['default_check_model_id'] == 'check'
    await client.put(settings, json={'default_text_model_id': runtime.model_id})
    document = runtime.document
    review = {'id': 'check', 'type': 'review.check', 'enabled_categories': ['requirements'],
              'acceptance_requirements': [{'id': 'required', 'content': '时长受限'}]}
    document['cards'].append(review)
    document.update(edges=[], input_order={})
    connect_check(document, 'm')
    await save_canvas(client, runtime.url, document, 1)
    checks = runtime.url + '/checks/check'
    preview = (await client.get(checks)).json()['data']
    assert preview['check_model_id'] == 'check'
    assert preview['estimated_calls'] == 1
    assert (await client.get(checks + '&check_model_id=no-text')).status_code == 409
    basis = preview['basis']
    request = {'expected_revision': basis['revision'], 'basis_hash': basis['basis_hash'], 'expected_calls': 1}
    changed = await client.post(checks + '/runs', json={**request, 'request_id': 'changed', 'check_model_id': runtime.model_id})
    assert changed.status_code == 409
    default = (await client.post(checks + '/runs', json={**request, 'request_id': 'default'})).json()['data']
    assert default['check_model_id'] == 'check'
    review['check_model_id'] = 'no-text'
    await save_canvas(client, runtime.url, document, 2)
    blocked = (await client.get(checks)).json()['data']
    assert blocked['estimated_calls'] == 0
    assert any('文字' in (item['reason'] or '') for item in blocked['items'])
    review['check_model_id'] = runtime.model_id
    await save_canvas(client, runtime.url, document, 3)
    saved = (await client.get(checks)).json()['data']
    assert saved['check_model_id'] == runtime.model_id
    item = saved['items'][0]
    request.update(request_id='saved', expected_revision=4, basis_hash=saved['basis']['basis_hash'], expected_calls=0)
    stale = await client.post(checks + '/runs', json=request)
    assert stale.status_code == 409, stale.text
    request['expected_calls'] = 1
    report = (await client.post(checks + '/runs', json=request)).json()['data']
    assert report['check_model_id'] == runtime.model_id
    review.pop('check_model_id')
    await save_canvas(client, runtime.url, document, 4)
    assert (await client.get(checks)).json()['data']['check_model_id'] == 'check'
    assert (await client.get(settings)).json()['data']['default_check_model_id'] == 'check'
    await client.put(settings, json={'default_check_model_id': None})
    calls = []

    class Review:
        def __init__(self, **params):
            calls.append(params['model'])

        async def ainvoke(self, messages):
            return SimpleNamespace(content=json.dumps({
                'results': [{'item_id': item['id'], 'outcome': 'risk', 'message': '时长不足', 'suggestion': '增加时长', 'submitted_excerpt': 'Frozen prompt'}],
            }))

    monkeypatch.setattr('app.task_worker.build_langchain_chat', Review)
    worker = TaskWorker(runtime.sessions)
    try:
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        assert sorted(calls) == ['frozen-model', 'review']
        history = (await client.get(checks + '/reports')).json()['data']
        assert next(row for row in history if row['id'] == report['id'])['results'][0]['item_id'] == item['id']
    finally:
        worker.text_pool.shutdown(wait=False)
