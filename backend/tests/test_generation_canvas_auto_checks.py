"""Automatic checks through real generation admission, settlement, and the Worker."""
from tests.canvas_urls import append_canvas_path
import asyncio
import json

import httpx
import pytest

from app.api.v1.routes.film.task_status import router as tasks_router
from app.models.llm import Model, Provider
from app.models.generation_canvas import GenerationCanvas
from app.services.generation_canvas.retirement_upgrade import upgrade_manual_acceptance
from app.task_worker import TaskWorker
from tests.test_generation_canvas_check_reference_media import solid_png
from tests.test_generation_canvas_checks import save_canvas
from tests.test_generation_canvas_images import image_storage  # noqa: F401
from tests.test_generation_canvas_runs import runtime  # noqa: F401


@pytest.mark.asyncio
@pytest.mark.parametrize('patch', [
    {'enabled': True}, {'enabled': False}, {'enabled': 'yes'},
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
async def test_upgraded_canvas_never_dispatches_checks_on_delivery_or_retry(runtime, image_storage):
    async with runtime.sessions.begin() as db:
        generation = await db.get(Model, runtime.model_id)
        generation.category, generation.name, generation.params = 'image', 'image-model', {}
        db.add(Provider(tenant_id="default", id='vision-provider', provider_key='aliyun_bailian', name='aliyun_bailian', api_key='frozen-check-key', base_url='https://vision.test/v1'))
        await db.flush()
        db.add(Model(id='vision', name='qwen3-vl-plus', provider_id='vision-provider', category='text'))

    runtime.app.include_router(tasks_router)
    client, url = runtime.client, runtime.url
    checks = url + '/checks/image'
    document = runtime.document
    document['cards'][0].update(id='image', type='model.image', config={'count': 3})
    for key in ('check', 'other'):
        document['cards'].append({'id': key, 'type': 'review.check', 'check_model_id': 'vision',
                                  'post_check_categories': ['R01', 'R03']})
        document['edges'].append({'id': key, 'source_card': 'image', 'source_port': 'check_basis',
                                  'target_card': key, 'target_port': 'check_basis'})
        document['input_order'][key] = {'check_basis': [key]}
    await save_canvas(client, url, document, 1)
    document['cards'][0]['acceptance_requirements'] = [{'id': 'style', 'content': '暖色风格'}]
    document['cards'][0]['automatic_check'] = {'enabled': True, 'check_model_id': 'vision'}
    async with runtime.maintenance.begin() as db:
        row = await db.get(GenerationCanvas, runtime.canvas_id)
        row.document = document
        await db.flush()
        await db.run_sync(lambda session: upgrade_manual_acceptance(session.connection()))
    calls = []

    def provider(request):
        if request.url.host == 'vision.test':
            calls.append('check')
            return httpx.Response(503)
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
            reopened = await get(url)
            assert 'automatic_check' not in reopened['document']['cards'][0]
            for name, partial in [('complete', False), ('partial', True), ('retry', False)]:
                data = await preview()
                assert 'automatic_checks' not in data
                accepted = await submit(name, data)
                await drain()
                assert await submit(name, data) == accepted
                await drain()
                state = await get(url + '/runtime')
                node = next(row['nodes'][0] for row in state['runs'] if row['id'] == accepted['run_id'])
                assert 'automatic_check_card_ids' not in node
                assert node['status'] == ('failed' if partial else 'succeeded')
                assert len(node['outputs']) == (2 if partial else 3)
                assert await get(append_canvas_path(checks, '/reports')) == []
                listed = await get(f'/tasks?project_id={runtime.project_id}')
                assert {row['task_kind'] for row in listed['items']} == {'image_generation'}
                assert calls == []
        finally:
            worker.text_pool.shutdown(wait=False)
