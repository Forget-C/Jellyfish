"""同一历史图片分别按原始证据复核、按新标准重验，且不能代用当前预览。"""
from uuid import uuid4
import asyncio
import base64
import json

import httpx
import pytest
from sqlalchemy import delete

from app.models.llm import Model, Provider
from app.models.studio import FileItem, FileUsage
from app.task_worker import TaskWorker
from tests.test_generation_canvas_check_reference_media import solid_png
from tests.test_generation_canvas_checks import save_canvas
from tests.test_generation_canvas_images import image_storage  # noqa: F401
from tests.test_generation_canvas_runs import runtime  # noqa: F401


@pytest.mark.asyncio
async def test_product_reassessment_keeps_fixed_evidence(runtime, image_storage):
    async with runtime.sessions.begin() as db:
        model = await db.get(Model, runtime.model_id)
        model.category, model.name, model.params = 'image', 'image-model', {}
        db.add(Provider(id='vision-provider', provider_key='aliyun_bailian', name='aliyun_bailian',
                        api_key='vision-key', base_url='https://vision.test/v1'))
        await db.flush()
        db.add(Model(id='vision', name='qwen3-vl-plus', provider_id='vision-provider', category='text'))

    client, url = runtime.client, runtime.url
    document = runtime.document
    target = document['cards'][0]
    target.update(id='image', type='model.image', config={'count': 1}, prompt={'segments': [{'id': 'scene', 'kind': 'text', 'text': '红伞'}]})
    document['cards'].append({'id': 'check', 'type': 'review.check', 'check_model_id': 'vision',
                              'acceptance_requirements': [{'id': 'color', 'content': '伞为红色', 'stage': 'post'}]})
    document['edges'].append({'id': 'observe', 'source_card': 'image', 'source_port': 'check_basis',
                              'target_card': 'check', 'target_port': 'check_basis'})
    document['input_order']['check'] = {'check_basis': ['observe']}
    await save_canvas(client, url, document, 1)
    checks = url + '/checks/check'
    calls = []
    red = solid_png((255, 0, 0))
    blue = solid_png((0, 0, 255))
    generated = []

    def provider(request):
        if request.url.host == 'media.test':
            return httpx.Response(200, content=red if len(generated) == 1 else blue,
                                  headers={'Content-Type': 'image/png'})
        body = json.loads(request.content)
        if request.url.host != 'vision.test':
            generated.append(body['prompt'])
            return httpx.Response(200, json={'data': [{'url': f'https://media.test/{len(generated)}'}]})
        text, image = body['messages'][1]['content']
        context = json.loads(text['text'])
        calls.append((context, base64.b64decode(image['image_url']['url'].split(',')[1])))
        return httpx.Response(200, json={'choices': [{'index': 0, 'finish_reason': 'stop', 'message': {
            'role': 'assistant', 'content': json.dumps({'results': [
                {'item_id': item['item_id'], 'outcome': 'risk', 'message': '需要确认', 'visible_evidence': '可见红色'}
                for item in context['requirements']
            ]}),
        }}]})

    async def get(path):
        response = await client.get(path)
        assert response.status_code == 200, response.text
        return response.json()['data']

    async def execute(path, payload):
        response = await client.post(path, json=payload)
        assert response.status_code == 200, response.text
        for _ in range(6):
            await worker.tick()
            if not worker.jobs:
                break
            await asyncio.gather(*worker.jobs.values())
        return response.json()['data']

    async def generate(key):
        preview = await execute(url + '/precheck', {'card_id': 'image'})
        await execute(url + '/runs', {'request_id': key, 'preview_token': preview['preview_token']})

    async def review(path, preview):
        assert preview['estimated_calls'] == 1
        standard, = [item for item in preview['items'] if item.get('standard')]
        await execute(path + '/runs', {'request_id': uuid4().hex, 'expected_revision': preview['revision'], 'expected_calls': 1,
                                      'basis_hash': preview['basis']['basis_hash'], 'item_id': standard['id'],
                                      'check_model_id': 'vision'})
        return (await get(checks + '/reports'))[0]

    async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as transport:
        worker = TaskWorker(runtime.sessions, client=transport)
        try:
            await generate('red')
            product, = await get(checks + '/products')
            suffix = f"/products/{product['run_id']}/{product['node_id']}/0"
            path = url + '/checks/check' + suffix
            original = await review(path, await get(path))
            assert calls[0][1] == red and original['results'][0]['observed_media'][0]['file_id'] == product['file_id']

            document = (await get(url))['document']
            target = document['cards'][0]
            target['prompt']['segments'][0]['text'] = '蓝伞'
            document['cards'][1]['acceptance_requirements'][0]['content'] = '伞为蓝色'
            await save_canvas(client, url, document, 2)
            await generate('blue')
            current, historical = await get(checks + '/products')
            assert current['file_id'] != product['file_id'] and historical == product
            assert '红伞' in generated[0] and '蓝伞' in generated[1]
            saved = await get(url)
            recheck = checks + f"/reports/{original['id']}/recheck"
            payload = {'item_id': original['items'][0]['id'], 'clarification': '请看伞面'}
            assert (await client.post(recheck.replace('/checks/check/', '/checks/image/'), json={**payload, 'request_id': 'other'})).status_code == 404
            await execute(recheck, {**payload, 'request_id': 'repeat'})
            repeated, retained = await get(checks + '/reports')
            assert retained == original and repeated['product'] == original['product']
            assert repeated['basis'] == original['basis'] and repeated['items'] == original['items']
            assert calls[1][0]['recheck']['original_result'] == original['results'][0]
            assert calls[1][0]['recheck']['clarification'] == '请看伞面'
            assert calls[1][0]['requirements'] == calls[0][0]['requirements']
            assert calls[1][1] == red

            preview = await get(checks + suffix + '&check_model_id=vision')
            assert preview['product'] == original['product'] and '红伞' in preview['basis']['input']['text']
            fresh = await review(checks + suffix, preview)
            assert fresh['items'][0]['standard']['content'] == '伞为蓝色'
            assert calls[2][1] == red and 'recheck' not in calls[2][0]
            assert [item['text'] for item in calls[2][0]['requirements']] == ['伞为蓝色']
            assert (await get(checks + '/reports')) == [fresh, repeated, original]
            assert await get(url) == saved

            async with runtime.sessions.begin() as db:
                file = await db.get(FileItem, product['file_id'])
                key = file.storage_key
                original_image = image_storage.pop(key)
            await execute(recheck, {**payload, 'request_id': 'missing'})
            missing = (await get(checks + '/reports'))[0]
            assert missing['results'][0]['outcome'] == 'indeterminate'
            assert not missing['results'][0].get('observed_media') and len(calls) == 3

            image_storage[key] = original_image
            async with runtime.sessions.begin() as db:
                await db.execute(delete(FileUsage).where(FileUsage.file_id == product['file_id']))
            restricted = await execute(recheck, {**payload, 'request_id': 'restricted'})
            assert restricted['results'][0]['outcome'] == 'indeterminate'
            assert '未观察原媒体' in restricted['results'][0]['message']
            assert not restricted['results'][0].get('observed_media') and len(calls) == 3
            assert (await get(checks + '/reports'))[-1] == original
        finally:
            worker.text_pool.shutdown(wait=False)
