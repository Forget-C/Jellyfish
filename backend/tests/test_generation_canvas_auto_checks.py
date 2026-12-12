"""Automatic checks through real generation admission, settlement, and the Worker."""
from tests.canvas_urls import append_canvas_path
import asyncio
import json

import httpx
import pytest

from app.api.v1.routes.film.task_status import router as tasks_router
from app.models.llm import Model, Provider
from app.services.task_service import AUTO_CHECK_DISPATCH, TaskService
from app.task_worker import TaskWorker
from tests.test_generation_canvas_check_reference_media import solid_png
from tests.test_generation_canvas_checks import save_canvas
from tests.test_generation_canvas_images import image_storage  # noqa: F401
from tests.test_generation_canvas_runs import runtime  # noqa: F401


@pytest.mark.asyncio
@pytest.mark.parametrize('patch', [
    {'enabled': 'yes'},
    {'enabled': True, 'post_check_categories': ['R07']},
    {'enabled': True, 'post_check_categories': ['R01', 'R01']},
    {'enabled': True, 'check_model_id': ''},
])
async def test_reject_invalid_automatic_scope(runtime, patch):
    document = runtime.document
    document['cards'][0]['automatic_check'] = patch
    await save_canvas(runtime.client, runtime.url, document, 1, expected_status=422)


@pytest.mark.asyncio
async def test_check_card_cannot_schedule_automatic_checks(runtime):
    document = runtime.document
    document['cards'].append({'id': 'observer', 'type': 'review.check', 'auto_post_check': True})
    await save_canvas(runtime.client, runtime.url, document, 1, expected_status=422)


@pytest.mark.asyncio
async def test_complete_result_sets_use_frozen_automatic_checks_once_per_product(runtime, image_storage):
    async with runtime.sessions.begin() as db:
        generation = await db.get(Model, runtime.model_id)
        generation.category, generation.name, generation.params = 'image', 'image-model', {}
        db.add(Provider(id='vision-provider', provider_key='aliyun_bailian', name='aliyun_bailian', api_key='frozen-check-key', base_url='https://vision.test/v1'))
        await db.flush()
        db.add(Model(id='vision', name='qwen3-vl-plus', provider_id='vision-provider', category='text'))

    runtime.app.include_router(tasks_router)
    client, url = runtime.client, runtime.url
    checks = url + '/checks/image'
    document = runtime.document
    document['cards'][0].update(id='image', type='model.image', config={'count': 3},
        acceptance_requirements=[{'id': 'style', 'content': '暖色风格'}])
    for key in ('check', 'other'):
        document['cards'].append({'id': key, 'type': 'review.check', 'check_model_id': 'vision',
                                  'post_check_categories': ['R01', 'R03']})
        document['edges'].append({'id': key, 'source_card': 'image', 'source_port': 'check_basis',
                                  'target_card': key, 'target_port': 'check_basis'})
        document['input_order'][key] = {'check_basis': [key]}
    document['cards'].append({'id': 'shared', 'type': 'direction.criterion', 'name': '背景', 'criterion_id': 'colors',
                              'acceptance_requirements': [{'id': 'color', 'content': '红色背景', 'stage': 'post'},
                                                          {'id': 'pre', 'content': '仅检查输入', 'stage': 'pre'},
                                                          {'id': 'off', 'content': '已关闭', 'enabled': False}]})
    document['edges'].append({'id': 'shared', 'source_card': 'shared', 'source_port': 'criterion',
                              'target_card': 'image', 'target_port': 'acceptance_basis'})
    document['input_order']['image'] = {'acceptance_basis': ['shared']}
    await save_canvas(client, url, document, 1)

    calls = []
    partial = False

    def provider(request):
        if request.url.host == 'vision.test':
            body = json.loads(request.content)
            requirements = json.loads(body['messages'][1]['content'][0]['text'])['requirements']
            calls.append((request.headers.get('authorization'), requirements))
            if len(calls) == 2:
                return httpx.Response(503)
            return httpx.Response(200, json={'choices': [{'index': 0, 'finish_reason': 'stop', 'message': {
                'role': 'assistant', 'content': json.dumps({'results': [
                    {'item_id': item['item_id'], 'outcome': 'risk', 'message': '原要求只部分可见', 'visible_evidence': '可见红色背景'}
                    for item in requirements
                ]}),
            }}]})
        if request.url.host == 'media.test':
            if partial and request.url.path.endswith('/2'):
                return httpx.Response(503)
            index = int(request.url.path[-1])
            return httpx.Response(200, content=solid_png((index * 100, 0, 0)), headers={'Content-Type': 'image/png'})
        count = json.loads(request.content)['n']
        return httpx.Response(200, json={'data': [{'url': f'https://media.test/{index}'} for index in range(count)]})

    async def get(path):
        response = await client.get(path)
        assert response.status_code == 200, response.text
        return response.json()['data']

    async def save(change):
        saved = await get(url)
        change(saved['document'])
        await save_canvas(client, url, saved['document'], saved['revision'])

    async def preview():
        response = await client.post(url + '/precheck', json={'card_id': 'image'})
        assert response.status_code == 200, response.text
        data = response.json()['data']
        assert data['can_run'], data
        return data

    async def submit(request_id, data):
        response = await client.post(url + '/runs', json={'request_id': request_id, 'preview_token': data['preview_token']})
        assert response.status_code == 200, response.text
        return response.json()['data']

    async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as transport:
        worker = TaskWorker(runtime.sessions, client=transport)

        async def drain():
            for _ in range(8):
                await worker.tick()
                if not worker.jobs:
                    return
                await asyncio.gather(*worker.jobs.values())

        try:
            disabled = await preview()
            assert disabled['automatic_checks'] == []
            old = await submit('disabled', disabled)
            await drain()
            assert await get(append_canvas_path(checks, f'/reports')) == []

            def enable(doc):
                doc['cards'][0]['automatic_check'] = {'enabled': True, 'check_model_id': 'vision',
                                                      'post_check_categories': ['R01', 'R03']}
            await save(enable)
            assert await get(append_canvas_path(checks, f'/reports')) == []
            accepted_preview = await preview()
            estimate, = accepted_preview['automatic_checks']
            assert estimate['check_card_id'] == 'image' and estimate['categories'] == ['R01', 'R03'] and estimate['target_card_id'] == 'image'
            assert estimate['check_model_id'] == 'vision' and estimate['check_model_name'] == 'qwen3-vl-plus'
            assert estimate['product_count'] == 3 and estimate['observation_method'] == 'image' and estimate['estimated_calls'] == 3
            accepted = await submit('enabled', accepted_preview)

            def change_after_accept(doc):
                doc['cards'][0]['automatic_check'] = {'enabled': False, 'post_check_categories': ['R03']}
                doc['cards'][1].update(post_check_categories=['R03'], check_model_id=None)
                shared = next(card for card in doc['cards'] if card['id'] == 'shared')
                shared['acceptance_requirements'][0]['content'] = '蓝色背景'
            await save(change_after_accept)
            async with runtime.sessions.begin() as db:
                (await db.get(Provider, 'vision-provider')).api_key = 'new-key'
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
            from tests.canvas_urls import canvas_params
            current = await get(url)
            blocked = await client.delete(url, params={**canvas_params(url), 'expected_revision': current['revision']})
            assert blocked.status_code == 409 and blocked.json()['detail']['code'] == 'CANVAS_TASK_BUSY'
            async with runtime.sessions.begin() as db:
                service = TaskService(db)
                interrupted = await service.claim_next(worker_id='interrupted-worker', kinds=(AUTO_CHECK_DISPATCH,))
                assert interrupted is not None
            assert await get(append_canvas_path(checks, f'/reports')) == []
            async with runtime.sessions.begin() as db:
                assert await TaskService(db).interrupt_previous_workers(worker_id=worker.worker_id) == 1
            await drain()
            reports = await get(append_canvas_path(checks, f'/reports'))
            assert len(reports) == 3 and {row['product']['position'] for row in reports} == {0, 1, 2}
            assert {row['product']['run_id'] for row in reports} == {accepted['run_id']}
            assert all(row['automatic'] and row['check_model_id'] == 'vision' for row in reports)
            assert all(row['configuration']['auto_post_check'] and row['configuration']['categories'] == ['R01', 'R03']
                       for row in reports)
            listed = await get(f'/tasks?project_id={runtime.project_id}')
            assert listed['items'] and not any(row['task_kind'] == AUTO_CHECK_DISPATCH for row in listed['items'])
            assert (await get(f'/tasks?project_id={runtime.project_id}&task_kind={AUTO_CHECK_DISPATCH}'))['items'] == []
            check_task = next(row for row in listed['items'] if row['task_kind'] == 'canvas_check')
            assert check_task['source']['project_id'] == runtime.project_id
            assert check_task['source']['canvas_id'] == runtime.canvas_id
            assert check_task['source']['check_card_id'] == 'image'
            assert check_task['source']['check_report_id'] in {row['id'] for row in reports}
            assert (await get(f'/tasks?project_id=wrong-project&target_id={check_task["target_id"]}'))['items'] == []
            assert {len(row['results']) for row in reports} == {0, 2}
            assert all({item['category'] for item in row['items']} == {'R01'} for row in reports)
            assert len(calls) == 3 and {header for header, _ in calls} == {'Bearer new-key'}
            assert all('红色背景' in str(requirements) and '蓝色背景' not in str(requirements) for _, requirements in calls)
            state = await get((url + f'/runtime'))
            node = next(row['nodes'][0] for row in state['runs'] if row['id'] == accepted['run_id'])
            assert node['status'] == 'succeeded' and node['current_output_updated']
            assert await submit('enabled', accepted_preview) == accepted
            async with runtime.sessions.begin() as db:
                # Deliver the same terminal notification again.
                await TaskService(db).finish(accepted['task_ids'][0])
            await drain()
            assert len(calls) == 3 and await get(append_canvas_path(checks, f'/reports')) == reports

            product = next(row for row in await get(append_canvas_path(checks, f'/products')) if row['run_id'] == old['run_id'])
            product_url = append_canvas_path(url + '/checks/check', f"/products/{product['run_id']}/{product['node_id']}/{product['position']}")
            manual = await get(product_url)
            assert manual['estimated_calls'] == 0
            assert not any(item['enabled'] for item in manual['items'])

            await save(enable)
            detached = await submit('detach', await preview())
            await save(lambda doc: doc.update(edges=[], input_order={}))
            await drain()
            assert len(calls) == 6
            assert len(await get(append_canvas_path(checks, '/reports'))) == 6
            generations = (await get((url + f'/runtime')))['runs']
            assert next(row for row in generations if row['id'] == detached['run_id'])['nodes'][0]['status'] == 'succeeded'

            cancel_run = await submit('cancel-report', await preview())
            for _ in range(2):
                await worker.tick()
                await asyncio.gather(*worker.jobs.values())
            pending = [row for row in await get(append_canvas_path(checks, f'/reports')) if row['product']['run_id'] == cancel_run['run_id']]
            assert len(pending) == 3 and all(row['executions'][0]['status'] == 'queued' for row in pending)
            cancelled = await client.post(append_canvas_path(checks, f"/reports/{pending[0]['id']}/cancel"))
            assert cancelled.status_code == 200, cancelled.text
            assert cancelled.json()['data']['executions'][0]['status'] == 'cancelled'
            await drain()
            final = await get(append_canvas_path(checks, f'/reports'))
            assert len(calls) == 8 and len(final) == 9
            assert next(row for row in final if row['id'] == pending[0]['id'])['results'] == []
            generations = (await get((url + f'/runtime')))['runs']
            assert next(row for row in generations if row['id'] == cancel_run['run_id'])['nodes'][0]['status'] == 'succeeded'

            partial = True
            incomplete = await submit('partial', await preview())
            await drain()
            assert len(calls) == 8 and await get(append_canvas_path(checks, f'/reports')) == final
            assert any(row['run_id'] == incomplete['run_id'] and row['generation_status'] == 'failed'
                       for row in await get(append_canvas_path(checks, f'/products')))

            async with runtime.sessions.begin() as db:
                await db.delete(await db.get(Model, 'vision'))
                await db.flush()
                await db.delete(await db.get(Provider, 'vision-provider'))
            original = next(row for row in reports if row['results'])
            item_id = original['results'][0]['item_id']
            response = await client.post(append_canvas_path(checks, f"/reports/{original['id']}/recheck"), json={
                'item_id': item_id, 'clarification': '请复核原画面',
            })
            assert response.status_code == 200, response.text
            await drain()
            reviewed = next(row for row in await get(append_canvas_path(checks, f'/reports')) if row['id'] == response.json()['data']['id'])
            assert reviewed['product'] == original['product'] and reviewed['results'] == []
            assert reviewed['executions'][0]['status'] == 'failed'
            assert reviewed['executions'][0]['reason'] == 'task_provider_unavailable'
            assert 'frozen-check-key' not in str(reviewed) and len(calls) == 8
            after = await get(append_canvas_path(checks, '/reports'))
            assert next(row for row in after if row['id'] == original['id']) == original
        finally:
            worker.text_pool.shutdown(wait=False)
