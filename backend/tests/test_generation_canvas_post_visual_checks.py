"""Historical visual checks use real media through HTTP, generation and Worker."""
from uuid import uuid4
from tests.canvas_urls import append_canvas_path
import asyncio
import base64
import json
import shutil
import subprocess
from datetime import timedelta

import httpx
import pytest

from app.models.llm import Model, Provider
from app.models.studio import FileItem
from app.services.studio.file_usages import upsert_file_usage
from app.services.task_service import utcnow
from app.task_worker import TaskWorker
from tests.test_generation_canvas_check_reference_media import solid_png
from tests.test_generation_canvas_checks import connect_check, save_canvas
from tests.test_generation_canvas_images import image_storage  # noqa: F401
from tests.test_generation_canvas_runs import runtime  # noqa: F401


@pytest.mark.asyncio
@pytest.mark.parametrize(('modality', 'with_reference', 'quality_only'), [
    ('image', False, False), ('video', False, False), ('image', True, False),
    ('image', False, True), ('image', True, True),
])
async def test_post_visual_check_shares_real_media_preserves_evidence_and_leaves_audio_unverified(
        runtime, image_storage, tmp_path, monkeypatch, modality, with_reference, quality_only):
    if modality == 'video' and not (shutil.which('ffmpeg') and shutil.which('ffprobe')):
        pytest.skip('ffmpeg and ffprobe required')
    red = solid_png((255, 0, 0))
    green = solid_png((0, 255, 0))
    media = red
    if modality == 'video':
        target = tmp_path / 'fixture.mp4'
        subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=64x64:r=10:d=1',
                        '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-vf', 'setpts=PTS+0.2/TB',
                        '-c:v', 'libx264', '-c:a', 'aac', str(target)], check=True)
        media = target.read_bytes()

    async with runtime.sessions.begin() as db:
        generation = await db.get(Model, runtime.model_id)
        generation.category = modality
        generation.name = 'gpt-image-1' if modality == 'image' else 'doubao-seedance'
        generation.params = {}
        if modality == 'video':
            (await db.get(Provider, runtime.provider_id)).provider_key = 'volcengine'
        db.add(Provider(tenant_id='default', id='visual-provider', provider_key='aliyun_bailian', name='aliyun_bailian', api_key='visual-secret',
                        base_url='https://vision.test/compatible-mode/v1'))
        await db.flush()
        db.add(Model(id='visual-model', name='qwen3-vl-flash' if modality == 'video' else 'qwen3-vl-plus', provider_id='visual-provider', category='text'))
        db.add(Model(id='text-only', name='text-only', provider_id='visual-provider', category='text'))
        if with_reference:
            db.add(FileItem(tenant_id='default', id='reference-image', name='coat.png', type='image', storage_key='files/coat-image', content_type='image/png'))
            await db.flush()
            await upsert_file_usage(db, file_id='reference-image', project_id=runtime.project_id, chapter_id=None, usage_kind='upload')
            image_storage['files/coat-image'] = (green, 'image/png', {})

    client, url = runtime.client, runtime.url
    document = runtime.document
    model = document['cards'][0]
    model.update(id='visual', type=f'model.{modality}', config={'ratio': '16:9', 'seconds': 5} if modality == 'video' else {'count': 1 if with_reference else 4})
    document['cards'] += [
        {'id': 'coat', 'type': 'content.costume', 'object_id': 'coat', 'name': '外套', 'text': '红色外套'},
        {'id': 'check', 'type': 'review.check', 'check_model_id': 'visual-model',
         'acceptance_requirements': [{'id': 'off', 'content': '停用要求', 'enabled': False}] if with_reference else []},
    ]
    document['edges'] = [
        {'id': 'coat', 'source_card': 'coat', 'source_port': 'text', 'target_card': 'visual', 'target_port': 'text'}
    ]
    document['input_order'] = {'visual': {'text': ['coat']}}
    model['prompt']['segments'] = [{'kind': 'text', 'id': 'background', 'text': '能看见红色背景。'}]
    model['prompt']['segments'].append({'id': 'coat-ref', 'kind': 'reference', 'binding_id': 'coat'})
    model['input_bindings'] = [
        {'id': 'coat', 'input_port': 'text', 'source': {'canvas_id': runtime.canvas_id, 'card_id': 'coat',
                                                        'port_id': 'text', 'position': 0}}
    ]
    if with_reference:
        def source(card_id, port, **extra):
            return {'canvas_id': runtime.canvas_id, 'card_id': card_id, 'port_id': port, 'position': 0, **extra}
        document['cards'] += [
            {'id': 'asset', 'type': 'content.image', 'file_id': 'reference-image'},
            {'id': 'reference', 'type': 'reference.costume', 'angle': '侧面',
             'name_binding': source('coat', 'object', object_id='coat'),
             'image_binding': {'file_id': 'reference-image', 'source': source('asset', 'image')}},
        ]
        document['edges'] += [
            {'id': 'name', 'source_card': 'coat', 'source_port': 'object', 'target_card': 'reference', 'target_port': 'name'},
            {'id': 'file', 'source_card': 'asset', 'source_port': 'image', 'target_card': 'reference', 'target_port': 'image_source'},
            {'id': 'image', 'source_card': 'reference', 'source_port': 'image', 'target_card': 'visual', 'target_port': 'image'},
        ]
        document['input_order']['reference'] = {'name': ['name'], 'image_source': ['file']}
        document['input_order']['visual']['image'] = ['image']
        model['input_bindings'].append({'id': 'image', 'input_port': 'image', 'source': source('reference', 'image')})
    model['prompt']['segments'].append({'id': 'voice-prompt', 'kind': 'text', 'text': '必须听见海浪声。'})
    connect_check(document, source='visual')
    await save_canvas(client, url, document, 1)

    calls = []
    def provider(request):
        if request.url.host == 'vision.test':
            body = json.loads(request.content)
            content = body['messages'][1]['content']
            calls.append(content)
            context = json.loads(content[0]['text'])
            return httpx.Response(200, json={'choices': [{'index': 0, 'finish_reason': 'stop', 'message': {
                'role': 'assistant', 'content': json.dumps({'results': [
                    {'item_id': item['item_id'], 'outcome': 'nonconforming' if item.get('quality_review') else 'conforming',
                     'message': '可见红色', 'suggestion': '核对边缘',
                     'visible_evidence': '当前画面中红色区域清晰'}
                    for item in context['requirements']
                ]}),
            }}]})
        if modality == 'image':
            images = [media] if with_reference else [green, media, green, green]
            return httpx.Response(200, json={'data': [{'b64_json': base64.b64encode(image).decode()} for image in images]})
        if request.method == 'POST':
            return httpx.Response(200, json={'id': 'remote-video'})
        if request.url.host == 'media.test':
            return httpx.Response(200, content=media, headers={'Content-Type': 'video/mp4'})
        return httpx.Response(200, json={'status': 'succeeded', 'content': {'video_url': 'https://media.test/video.mp4'}})

    clock = [utcnow()]
    monkeypatch.setattr('app.task_worker.utcnow', lambda: clock[0])
    monkeypatch.setattr('app.services.task_service.utcnow', lambda: clock[0])
    async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as transport:
        worker = TaskWorker(runtime.sessions, client=transport)

        async def advance():
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
            clock[0] += timedelta(seconds=10)

        try:
            compiled = (await client.post(url + '/precheck', json={'card_id': 'visual'})).json()['data']
            assert compiled['can_run'], compiled
            generation = await client.post(url + '/runs', json={'request_id': 'visual-generation', 'preview_token': compiled['preview_token']})
            assert generation.status_code == 200, generation.text
            await advance()
            await advance()
            products = url + '/checks/check/products'
            outputs = (await client.get(products)).json()['data']
            product = outputs[1] if len(outputs) > 1 else outputs[0]
            if modality == 'image' and not with_reference:
                assert [row['position'] for row in outputs] == [0, 1, 2, 3]
                assert product['position'] == 1 and outputs[0]['file_id'] != product['file_id']
            assert product['modality'] == modality and product['generation_status'] == 'succeeded'
            inspection = append_canvas_path(products, f"/{product['run_id']}/{product['node_id']}/{product['position']}")

            if quality_only:
                quality = (await client.get(inspection + '&quality=artifacts')).raise_for_status().json()['data']
                item, = quality['items']
                assert item['label'] == '专业审看' and '画面异常' in item['requirement'] and not item.get('standard')
                assert quality['estimated_calls'] == 1 and not calls
                assert (await client.get(inspection + '&quality=motion')).status_code == 422
                assert (await client.get(inspection + '&quality=invalid')).status_code == 422
                assert (await client.get(inspection + '&quality=artifacts&check_model_id=text-only')).status_code == 409
                request = {'expected_revision': 2, 'basis_hash': quality['basis']['basis_hash'], 'expected_calls': 1}
                assert (await client.post(inspection + '/runs', json={'request_id': 'continuity', **request, 'quality': 'continuity'})).status_code == 409
                response = await client.post(inspection + '/runs', json={'request_id': 'artifacts', **request, 'quality': 'artifacts'})
                assert response.status_code == 200, response.text
                await advance()
                quality_report, = (await client.get(url + '/checks/check/reports')).json()['data']
                result, = quality_report['results']
                assert result['outcome'] == 'risk' and result['suggestion'] == '核对边缘'
                assert result['observed_media'][0]['file_id'] == product['file_id']
                assert len(calls) == 1 and len(calls[0]) == 2
                row, = json.loads(calls[0][0]['text'])['requirements']
                assert row['quality_review'] and '画面异常' in row['text']
                saved = (await client.get(url)).json()['data']['document']['cards'][2]
                assert [(item['id'], item['enabled']) for item in saved.get('acceptance_requirements', [])] == (
                    [('off', False)] if with_reference else [])
                assert (await client.get(products)).json()['data'] == outputs
                document['cards'][2]['check_model_id'] = 'text-only'
                await save_canvas(client, url, document, 2)
                blocked = (await client.get(inspection + '&quality=artifacts')).json()['data']
                assert blocked['estimated_calls'] == 0 and blocked['items'][0]['reason']
                request['expected_revision'] = blocked['revision']
                denied = await client.post(inspection + '/runs', json={'request_id': 'limited', **request, 'quality': 'artifacts',
                    'check_model_id': 'text-only', 'expected_calls': 0, 'basis_hash': blocked['basis']['basis_hash']})
                denied.raise_for_status()
                limited = denied.json()['data']
                assert limited['items'][0]['requirement'] == item['requirement'] and limited['omitted'][0]['reason']
                document['cards'][2]['check_model_id'] = 'visual-model'
                await save_canvas(client, url, document, 3)
                restored = (await client.get(inspection + '&quality=artifacts')).json()['data']
                request.update(expected_revision=restored['revision'], basis_hash=restored['basis']['basis_hash'])
                image_storage.clear()
                response = await client.post(inspection + '/runs', json={'request_id': 'missing', **request, 'quality': 'artifacts'})
                response.raise_for_status()
                await advance()
                failed = (await client.get(url + '/checks/check/reports')).json()['data'][0]
                assert len(calls) == 1
                assert failed['results'][0]['outcome'] == 'indeterminate' and failed['results'][0]['message']
                return
            document = (await client.get(url)).json()['data']['document']
            document['cards'][0]['prompt']['segments'][0]['text'] = '能看见蓝色背景'
            document['cards'][2]['acceptance_requirements'] = [
                {'id': 'red', 'content': '红色背景', 'scope': '首帧', 'stage': 'post'},
                {'id': 'voice', 'content': '对白清晰'},
            ]
            if modality == 'video':
                document['cards'][2]['acceptance_requirements'].append({'id': 'action', 'content': '逐渐变红'})
            if modality == 'image' and not with_reference:
                candidates = (await client.get(url + '/cards/check/outputs')).json()['data']['candidates']
                assert [output['source']['position'] for output in candidates] == [0, 1, 2, 3]
                document['cards'][2]['acceptance_requirements'][0].update(content='@图片2 红色背景', document={'segments': [
                    {'kind': 'reference', 'id': 'image', 'source': candidates[1]['source']},
                    {'kind': 'text', 'id': 'body', 'text': ' 红色背景'},
                ]})
            await save_canvas(client, url, document, 2)
            if modality == 'image' and not with_reference:
                first = append_canvas_path(products, f"/{product['run_id']}/{product['node_id']}/0")
                first_preview = (await client.get(first)).raise_for_status().json()['data']
                assert not any(item['field_id'] == 'red' for item in first_preview['items'])
                assert any(item['field_id'] == 'voice' for item in first_preview['items'])
            assert (await client.get(inspection + '&check_model_id=text-only')).status_code == 409
            ready = (await client.get(inspection)).json()['data']
            assert ready['check_model_id'] == 'visual-model'
            assert all(item['estimated_calls'] == int(item['availability'] == 'ready') for item in ready['items'])
            assert ready['product']['file_id'] == product['file_id']
            assert ready['basis']['revision'] == 2 and ready['revision'] == 3
            spoken = next(item for item in ready['items'] if item['field_id'] == 'prompt:voice-prompt:0')
            assert spoken['availability'] == 'unavailable' and '音轨未核验' in spoken['reason']
            assert ready['estimated_calls'] == (2 if with_reference else 1) and not calls
            assert {item['category'] for item in ready['items'] if item['availability'] == 'ready'} == {'R01', 'R02'}
            submitted = await client.post(inspection + '/runs', json={
                'request_id': 'ready',
                'expected_revision': ready['revision'], 'basis_hash': ready['basis']['basis_hash'], 'expected_calls': ready['estimated_calls'],
            })
            assert submitted.status_code == 200, submitted.text
            await advance()
            history, = (await client.get(url + '/checks/check/reports')).json()['data']
            assert history['product']['result_set_id'] == product['result_set_id']
            assert sorted(map(len, calls)) == ([2, 3] if with_reference else [2])
            general = next(call for call in calls if len(call) == 2)
            assert '红色背景' in general[0]['text'] and '蓝色背景' not in general[0]['text']
            assert '对白清晰' not in general[0]['text']
            image = base64.b64decode(general[1]['image_url']['url'].split(',')[1])
            assert image.startswith(b'\x89PNG\r\n\x1a\n')
            if modality == 'image':
                assert image == red
            if with_reference:
                comparison = next(call for call in calls if len(call) == 3)
                assert '原描述' in comparison[0]['text'] and '侧面' in comparison[0]['text'] and '红色背景' not in comparison[0]['text']
                assert base64.b64decode(comparison[2]['image_url']['url'].split(',')[1]) == green
            standards = [item for item in history['items'] if item.get('standard')]
            assert {item['source']['card_id'] for item in standards} == {'check'}
            assert {item['field_id'] for item in standards} >= {'red', 'voice'}
            standard, = [item for item in standards if item['availability'] == 'ready']
            assert standard['field_id'] == 'red' and len(history['results']) == 2
            voice = next(item for item in ready['items'] if item['field_id'] == 'voice')
            assert voice['availability'] == 'unavailable' and '声画同步未核验' in voice['reason']
            if modality == 'video':
                motion = next(item for item in ready['items'] if item['field_id'] == 'action')
                assert motion['availability'] == 'unavailable' and '视频序列' in motion['reason']
            for result in history['results']:
                evidence = result['observed_media'][0]
                assert evidence['file_id'] == product['file_id'] and evidence['modality'] == modality
                assert evidence.get('frame_at_ms') == (200 if modality == 'video' else None)
                assert '音轨未核验' in result['boundary']
            if with_reference:
                result = next(result for result in history['results'] if result['item_id'].startswith('R02:'))
                assert result['observed_media'][1]['file_id'] == 'reference-image'
            assert any(row['item_id'] == voice['id'] for row in history['omitted'])
            assert 'visual-secret' not in str(history) and 'base64' not in str(history)
            document['cards'][2]['check_model_id'] = 'text-only'
            await save_canvas(client, url, document, 3)
            unavailable = (await client.get(inspection)).json()['data']
            assert unavailable['estimated_calls'] == 0
            assert all(item['availability'] == 'unavailable' for item in unavailable['items'])
            assert '图片读取能力' in unavailable['reason']

            selected_category = 'R02' if with_reference else 'R01'
            item_id = next(item['id'] for item in history['items'] if item['category'] == selected_category and item['availability'] == 'ready')
            response = await client.post((url + f"/checks/check/reports/{history['id']}/recheck"), json={
                'request_id': uuid4().hex,
                'item_id': item_id, 'clarification': '请复看原画面的红色区域',
            })
            assert response.status_code == 404, response.text
            assert len(calls) == (2 if with_reference else 1)
        finally:
            worker.text_pool.shutdown(wait=False)


@pytest.mark.asyncio
@pytest.mark.parametrize('modality', ['image', 'video'])
@pytest.mark.parametrize(('quality', 'finish', 'change'), [
    (False, 'stop', None), (True, 'stop', None), (False, 'length', None),
    (False, 'stop', 'revoke'), (False, 'stop', 'download'), (False, 'stop', 'swap'), (False, 'stop', 'cancel'),
])
async def test_independent_media_checks_uploaded_bytes_and_pins_file(
        runtime, image_storage, tmp_path, modality, quality, finish, change, monkeypatch):
    from app.api.v1.routes.studio.files import router
    runtime.app.include_router(router, prefix="/files")
    client, url, document = runtime.client, runtime.url, runtime.document
    if modality == 'video' and not (shutil.which('ffmpeg') and shutil.which('ffprobe')):
        pytest.skip('ffmpeg and ffprobe required')
    async with runtime.sessions.begin() as db:
        db.add(Provider(tenant_id='default', id='visual-provider', provider_key='aliyun_bailian', name='aliyun_bailian', api_key='secret',
                        base_url='https://vision.test/compatible-mode/v1'))
        await db.flush()
        db.add(Model(id='vision', name='qwen3-vl-plus', provider_id='visual-provider', category='text'))
    files = []
    for color in ['red', 'blue']:
        if modality == 'image':
            data = solid_png((255, 0, 0) if color == 'red' else (0, 0, 255))
            upload = ('shot.png', data, 'image/png')
        else:
            path = tmp_path / (color + '.mp4')
            subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', f'color={color}:s=64x64:r=10:d=2',
                            '-c:v', 'libx264', str(path)], check=True)
            upload = ('shot.mp4', path.read_bytes(), 'video/mp4')
        result = await client.post('/files/upload', files={'file': upload},
            data={'project_id': runtime.project_id, 'usage_kind': 'canvas_upload', 'source_ref': runtime.canvas_id})
        files.append(result.raise_for_status().json()['data']['id'])
    source = {'id': 'asset', 'type': f'content.{modality}', 'file_id': files[0]}
    document.update(cards=[source, {'id': 'check', 'type': 'review.check', 'check_model_id': 'vision',
        'acceptance_requirements': [] if quality else [{'id': 'red', 'content': '画面可见红色区域'}]}], edges=[], input_order={})
    connect_check(document, 'asset')
    await save_canvas(client, url, document, 1)
    checks = url + '/checks/check'
    inspect = checks + '/contents/asset'
    calls = []

    async def revoke_blue():
        from sqlalchemy import delete
        from app.models.studio import FileUsage
        async with runtime.sessions.begin() as db:
            await db.execute(delete(FileUsage).where(FileUsage.file_id == files[1]))

    async def swap():
        source['file_id'] = files[1]
        await save_canvas(client, url, document, 2)

    async def provider(request):
        if change == 'swap' and not calls:
            await swap()
        if change == 'revoke' and calls:
            await revoke_blue()
        if change == 'cancel' and calls:
            current, _ = (await client.get(checks + '/reports')).raise_for_status().json()['data']
            (await client.post(checks + f"/reports/{current['id']}/cancel")).raise_for_status()
        content = json.loads(request.content)['messages'][1]['content']
        calls.append(content[1])
        requirement, = json.loads(content[0]['text'])['requirements']
        evidence = {'evidence_start_ms': 500, 'evidence_end_ms': 1500} if modality == 'video' else {}
        answer = {'item_id': requirement['item_id'], 'outcome': 'conforming', 'message': '已观察画面',
                  'visible_evidence': '左上角有红色区域', **evidence}
        return httpx.Response(200, json={'choices': [{'index': 0, 'finish_reason': finish, 'message': {
            'role': 'assistant', 'content': json.dumps({'results': [answer]})}}]})

    async def submit():
        preview = (await client.get(inspect)).raise_for_status().json()['data']
        assert preview['estimated_calls'] == 1, preview
        assert preview['content']['file_id'] == source['file_id']
        return {'request_id': uuid4().hex, 'expected_revision': preview['revision'], 'basis_hash': preview['basis']['basis_hash'], 'expected_calls': 1}

    assert (await client.get(inspect + f'&check_model_id={runtime.model_id}')).status_code == 409
    async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as transport:
        worker = TaskWorker(runtime.sessions, client=transport)
        try:
            if quality:
                mode = 'motion' if modality == 'video' else 'artifacts'
                preview = (await client.get(inspect + f'&quality={mode}')).raise_for_status().json()['data']
                assert preview['estimated_calls'] == 1 and not calls
                body = {'request_id': 'quality', 'expected_revision': preview['revision'],
                        'basis_hash': preview['basis']['basis_hash'], 'expected_calls': 1, 'quality': mode}
                assert (await client.post(inspect + '/runs', json={**body, 'quality': None})).status_code == 409
                (await client.post(inspect + '/runs', json=body)).raise_for_status()
                await worker.tick()
                await asyncio.gather(*worker.jobs.values())
                report, = (await client.get(checks + '/reports')).json()['data']
                assert len(calls) == 1 and calls[0]['type'] == modality + '_url'
                assert report['items'][0]['label'] == '专业审看' and not report['items'][0].get('standard')
                assert report['results'][0]['outcome'] == 'indeterminate'
                return
            (await client.post(inspect + '/runs', json=await submit())).raise_for_status()
            if change != 'swap':
                await swap()
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
            saved = (await client.get(url)).raise_for_status().json()['data']['document']
            assert saved['cards'][0]['file_id'] == files[1]
            if change == 'swap':
                historical, = (await client.get(checks + '/reports')).raise_for_status().json()['data']
                assert historical['content']['file_id'] == files[0] and historical['results']
            if finish == 'length':
                report, = (await client.get(checks + '/reports')).json()['data']
                assert report['content']['file_id'] == files[0] and len(calls) == 1
                assert not report['results'] and report['executions'][0]['status'] == 'failed'
                return
            (await client.post(inspect + '/runs', json=await submit())).raise_for_status()
            if change == 'download':
                from app.core import storage
                download = storage.download_file

                async def withdraw(**kwargs):
                    content = await download(**kwargs)
                    await revoke_blue()
                    return content

                monkeypatch.setattr(storage, 'download_file', withdraw)
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
            new, old = (await client.get(checks + '/reports')).json()['data']
            assert [row['content']['file_id'] for row in (old, new)] == files
            if change == 'download':
                assert len(calls) == 1 and old['results']
                assert not new['results'] and new['executions'][0]['status'] == 'failed'
                return
            assert len(calls) == 2 and calls[0] != calls[1]
            assert calls[0]['type'] == modality + '_url'
            media, = old['results'][0]['observed_media']
            assert media['file_id'] == files[0] and not old.get('product')
            if modality == 'video':
                assert media['evidence_range'] == {'start_ms': 500, 'end_ms': 1500}
            else:
                assert base64.b64decode(calls[0]['image_url']['url'].split(',')[1]) == solid_png((255, 0, 0))
                assert base64.b64decode(calls[1]['image_url']['url'].split(',')[1]) == solid_png((0, 0, 255))
            if change == 'cancel':
                assert not new['results'] and new['executions'][0]['status'] == 'cancelled'
                return
            if change == 'revoke':
                assert not new['results'] and new['executions'][0]['status'] == 'failed', new
                return
            lead = {'item_id': old['items'][0]['id'], 'clarification': '确认原画面'}
            assert (await client.post(checks + f"/reports/{old['id']}/recheck", json={**lead, 'request_id': 'old'})).status_code == 404
            assert len(calls) == 2
            admission = await submit()
            async with runtime.sessions.begin() as db:
                key = (await db.get(FileItem, files[1])).storage_key
            original = image_storage.pop(key)
            lost = (await client.get(inspect)).raise_for_status().json()['data']
            assert lost['estimated_calls'] == 0 and '素材' in lost['reason']
            assert (await client.post(inspect + '/runs', json=admission)).status_code == 409
            image_storage[key] = (b'invalid', 'application/octet-stream', {})
            invalid = (await client.get(inspect)).raise_for_status().json()['data']
            assert invalid['estimated_calls'] == 0 and invalid['reason']
            image_storage[key] = original
            from sqlalchemy import delete
            from app.models.studio import FileUsage
            async with runtime.sessions.begin() as db:
                await db.execute(delete(FileUsage).where(FileUsage.file_id == files[1], FileUsage.usage_kind == 'canvas_content'))
            revoked = (await client.get(inspect)).raise_for_status().json()['data']
            assert revoked['estimated_calls'] == 0 and revoked['reason']
            assert (await client.post(inspect + '/runs', json=admission)).status_code == 409
            blocked = await client.post(checks + f"/reports/{new['id']}/recheck", json={**lead, 'request_id': 'blocked'})
            assert blocked.status_code == 404
            assert len(calls) == 2
        finally:
            worker.text_pool.shutdown(wait=False)
