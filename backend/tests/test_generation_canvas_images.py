"""Actual canvas HTTP → submitter → worker image requests and archived results."""
from tests.canvas_prompt_fixtures import bind_document_prompts
import asyncio
import base64
import json
import httpx
import pytest
from botocore.exceptions import ClientError
from app.core import storage
from app.models.llm import Model
from tests.test_generation_canvas_runs import runtime  # noqa: F401


def result_png(label: bytes) -> bytes:
    """为每个结果位置生成像素可区分且可解码的原件。"""
    from hashlib import sha256
    from io import BytesIO
    from PIL import Image

    buffer = BytesIO()
    Image.new('RGB', (8, 8), tuple(sha256(label).digest()[:3])).save(buffer, 'PNG')
    return buffer.getvalue()


@pytest.fixture
def image_storage(monkeypatch):
    objects = {}
    async def head(*, key):
        if key not in objects:
            raise ClientError({'Error': {'Code': 'NoSuchKey'}}, 'HeadObject')
        content, mime, extra = objects[key]
        return storage.StoredFileInfo(key=key, url='unused', size=len(content), content_type=mime, extra=extra)
    async def upload(*, key, data, content_type, extra_args=None):
        objects[key] = (data if isinstance(data, bytes) else data.read(), content_type, extra_args)
    async def download(*, key, max_bytes=None):
        return objects[key][0][:max_bytes]
    async def copy(*, key, target):
        target.write(objects[key][0])
    monkeypatch.setattr(storage, 'copy_file_to', copy)
    monkeypatch.setattr(storage, 'get_file_info', head)
    monkeypatch.setattr(storage, 'upload_file', upload)
    monkeypatch.setattr(storage, 'download_file', download)
    return objects


async def image_card(runtime, count=3):
    async with runtime.sessions.begin() as db:
        model = await db.get(Model, runtime.model_id)
        model.category, model.name = 'image', 'image-model'
        model.capability_profile = {'image_modes': {'edit': {'supported': True}}}
    runtime.document['cards'][0].update(id='image', type='model.image', config={'count': count, 'target_ratio': '1:1', 'resolution_profile': 'standard'})
    response = await runtime.client.put(runtime.url, json={'request_id': 'image-card', 'expected_revision': 1, 'document': runtime.document})
    assert response.status_code == 200, response.text


@pytest.mark.asyncio
async def test_canvas_image_capability_exposes_only_requestable_ratio_profiles(runtime):
    await image_card(runtime, 1)
    async with runtime.sessions.begin() as db:
        model = await db.get(Model, runtime.model_id)
        model.capability_profile = {'image_modes': {
            'text_to_image': {
                'ratios': ['1:1', '16:9'],
                'sizes': ['1024x1024'],
                'max_outputs': 1,
            },
            'edit': {'supported': False},
        }}

    response = await runtime.client.get(runtime.url + f'/models/{runtime.model_id}/capability')
    assert response.status_code == 200, response.text
    capability = response.json()['data']
    assert capability['input_ports'] == ['text']
    generation = capability['image_modes']['text_to_image']
    assert generation['resolution_profiles'] == {'1:1': {'standard': '1024x1024'}}
    assert generation['max_count'] == 1
    assert capability['image_modes']['edit']['supported'] is False

    runtime.document['cards'][0]['config']['resolution_profile'] = 'high'
    saved = await runtime.client.put(runtime.url, json={'request_id': 'invalid-size', 'expected_revision': 2, 'document': runtime.document})
    assert saved.status_code == 200, saved.text
    preview = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'image'})).json()['data']
    assert not preview['can_run']
    assert any(item['target'].get('path') == ['config', 'resolution_profile'] for item in preview['diagnostics'])


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['app-handler'], indirect=True)
@pytest.mark.parametrize('changed_mode', ['edit', 'text_to_image'])
async def test_preview_rechecks_only_the_image_mode_used_in_this_run(runtime, changed_mode):
    await image_card(runtime, 1)
    before = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'image'})).json()['data']
    assert before['can_run']
    changed = await runtime.client.patch(f'/api/v1/llm/models/{runtime.model_id}', json={
        'capability_profile': {'image_modes': {changed_mode: {'ratios': ['1:1']}}},
    })
    assert changed.status_code == 200, changed.text
    response = await runtime.client.post(runtime.url + '/runs', json={
        'request_id': 'changed-image-mode', 'preview_token': before['preview_token'],
    })
    if changed_mode == 'edit':
        assert response.status_code == 200, response.text
    else:
        assert response.status_code == 409, response.text
        issue = response.json()['data']
        assert issue['code'] == 'PREVIEW_STALE'
        assert issue['target'] == {'card_id': 'image', 'path': ['config', 'target_ratio'], 'capability': 'image_output'}
        assert '重新预检' in issue['message']
        accepted, fresh = await accept(runtime, 'fresh-image-mode')
        assert accepted['run_id'] and fresh['revision'] == before['revision']
        assert fresh['model']['params'] == before['model']['params']


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', [None, 'mysql'], indirect=True)
async def test_image_worker_publishes_all_ordered_results_and_history_content(runtime, image_storage):
    await image_card(runtime)
    accepted, preview = await accept(runtime)
    calls = []
    def provider(request):
        calls.append(request)
        return httpx.Response(200, json={'data': [{'b64_json': base64.b64encode(result_png(value)).decode()} for value in (b'first', b'second', b'third')]})
    from app.task_worker import TaskWorker
    async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as client:
        worker = TaskWorker(runtime.sessions, client=client)
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        worker.text_pool.shutdown(wait=False)
    assert len(calls) == 1
    assert json.loads(calls[0].content) == {'prompt': 'Frozen prompt', 'model': 'image-model', 'size': '1024x1024', 'n': 3, 'response_format': 'url'}
    state = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    node = state['runs'][0]['nodes'][0]
    assert node['status'] == 'succeeded', node
    assert node['result_set_id'] and node['current_output_updated']
    assert [item['source']['position'] for item in state['current_outputs']['image']] == [0, 1, 2]
    assert [image_storage['generated/' + accepted['task_ids'][0] + '/' + str(i)][0] for i in range(3)] == [result_png(label) for label in (b'first', b'second', b'third')]
    card = (await runtime.client.get(runtime.url + f"/runs/{accepted['run_id']}/nodes/{node['id']}/outputs/1/content")).json()['data']
    assert card['type'] == 'content.image' and card['file_id'] == node['outputs'][1]['file_id']
    assert card['origin']['position'] == 1 and not card['origin']['incomplete']
    runtime.document['cards'].append(card)
    saved = await runtime.client.put(runtime.url, json={'request_id': 'save-image', 'expected_revision': 2, 'document': runtime.document})
    assert saved.status_code == 200, saved.text


async def accept(runtime, request_id='run'):
    preview = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'image'})).json()['data']
    assert preview['can_run'], preview
    result = await runtime.client.post(runtime.url + '/runs', json={'request_id': request_id, 'preview_token': preview['preview_token']})
    assert result.status_code == 200, result.text
    return result.json()['data'], preview


@pytest.mark.asyncio
@pytest.mark.parametrize('sources,expected', [(['three', 'three'], [b'three']), (['three', 'alias', 'three'], [b'three', b'three'])])
async def test_actual_image_subset_uses_identity_order_and_never_replaces_literal_words(runtime, image_storage, sources, expected):
    from app.models.studio_prompts_files_timeline import FileItem
    from app.services.studio.file_usages import upsert_file_usage
    await image_card(runtime, 1)
    async with runtime.sessions.begin() as db:
        for name in ('one', 'two', 'three'):
            key = 'files/references/' + name
            image_storage[key] = (name.encode(), 'image/png', {})
            db.add(FileItem(tenant_id='default', id=name, name=name, type='image', storage_key=key, content_type='image/png'))
        await db.flush()
        for name in ('one', 'two', 'three'):
            await upsert_file_usage(db, file_id=name, project_id=runtime.project_id, chapter_id=None, usage_kind='upload')
    for name in ('one', 'two', 'three', 'alias'):
        runtime.document['cards'].append({'id': name, 'type': 'content.image', 'file_id': 'three' if name == 'alias' else name})
    runtime.document['edges'] = [{'id': name, 'source_card': name, 'source_port': 'image', 'target_card': 'image', 'target_port': 'image'} for name in ('one', 'two', 'three', 'alias')]
    runtime.document['input_order'] = {'image': {'image': ['one', 'two', 'three', 'alias']}}
    runtime.document['cards'][0]['prompt']['segments'] = [{'kind': 'text', 'id': 'literal', 'text': '普通图片3 [media:1] '}] + [
        {'kind': 'reference', 'id': str(index), 'source': {'canvas_id': runtime.canvas_id, 'card_id': name, 'port_id': 'image', 'position': 0}} for index, name in enumerate(sources)]
    assert (await runtime.client.put(runtime.url, json={'request_id': 'refs', 'expected_revision': 2, 'document': bind_document_prompts(runtime.document)})).status_code == 200
    from tests.test_canvas_acceptance_requirements import upgrade_prompt
    old = (await runtime.client.get(runtime.url)).json()['data']['document']
    image = old['cards'][0]
    image['acceptance_requirements'] = [{'id': 'local', 'content': '普通图片3 [media:1] '}]
    image['prompt']['segments'][0] = {'kind': 'requirement', 'id': 'literal', 'card_id': 'image', 'requirement_id': 'local'}
    await upgrade_prompt(runtime, old)
    _, preview = await accept(runtime)
    calls = []
    def provider(request):
        calls.append(request)
        return httpx.Response(200, json={'data': [{'b64_json': base64.b64encode(result_png(b'x')).decode()}]})
    from app.task_worker import TaskWorker
    async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as client:
        worker = TaskWorker(runtime.sessions, client=client)
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        worker.text_pool.shutdown(wait=False)
    assert len(calls) == 1 and calls[0].url.path == '/v1/images/edits'
    body = json.loads(calls[0].content)
    assert [base64.b64decode(item['image_url'].split(',')[1]) for item in body['images']] == expected
    assert body['prompt'] == '普通图片3 [media:1] ' + ''.join('image ' + str(1 if name == 'three' else 2) for name in sources)
    assert preview['input']['text'] == body['prompt']
    assert [item['token'] for item in preview['input']['media']] == (['@图片3'] if len(expected) == 1 else ['@图片3', '@图片4'])


@pytest.mark.asyncio
async def test_pending_processor_outputs_reserve_image_reference_capacity(runtime):
    await image_card(runtime, 1)
    async with runtime.sessions.begin() as db:
        (await db.get(Model, runtime.model_id)).capability_profile = {
            'image_modes': {'edit': {'supported': True, 'max_reference_images': 1}},
        }
    card = runtime.document['cards'][0]
    sources = ('pending-first', 'pending-last')
    runtime.document['cards'].extend([
        {'id': sources[0], 'type': 'processor.first_frame'},
        {'id': sources[1], 'type': 'processor.last_frame'},
    ])
    runtime.document['edges'] = [
        {'id': name, 'source_card': name, 'source_port': 'image', 'target_card': card['id'], 'target_port': 'image'}
        for name in sources
    ]
    runtime.document['input_order'] = {card['id']: {'image': list(sources)}}
    both_bindings = [
        {'id': name, 'input_port': 'image',
         'source': {'canvas_id': runtime.canvas_id, 'card_id': name, 'port_id': 'image', 'position': 0}}
        for name in sources
    ]
    card['input_bindings'] = both_bindings[:1]
    accepted = await runtime.client.put(runtime.url, json={
        'request_id': 'first-pending-image', 'expected_revision': 2, 'document': runtime.document,
    })
    assert accepted.status_code == 200, accepted.text
    card['input_bindings'] = both_bindings
    rejected = await runtime.client.put(runtime.url, json={
        'request_id': 'two-pending-images', 'expected_revision': 3, 'document': runtime.document,
    })
    assert rejected.status_code == 422, rejected.text
    assert rejected.json()['detail']['code'] == 'REFERENCE_COUNT_EXCEEDED'


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['app-handler'], indirect=True)
async def test_image_edit_checks_new_adoption_and_sends_mode_size(runtime, image_storage):
    from app.models.studio_prompts_files_timeline import FileItem
    from app.services.studio.file_usages import upsert_file_usage
    from app.task_worker import TaskWorker

    await image_card(runtime, 1)
    profile = {'image_modes': {'edit': {
        'supported': True, 'ratios': ['16:9'], 'sizes': ['2048x1152'], 'max_outputs': 1, 'max_reference_images': 1,
    }}}
    async with runtime.sessions.begin() as db:
        (await db.get(Model, runtime.model_id)).capability_profile = profile
        for name in ('one', 'two'):
            key = 'files/references/' + name
            image_storage[key] = (name.encode(), 'image/png', {})
            db.add(FileItem(tenant_id='default', id=name, name=name, type='image', storage_key=key, content_type='image/png'))
        await db.flush()
        for name in ('one', 'two'):
            await upsert_file_usage(db, file_id=name, project_id=runtime.project_id, chapter_id=None, usage_kind='upload')

    card = runtime.document['cards'][0]
    for name in ('one', 'two'):
        runtime.document['cards'].append({'id': name, 'type': 'content.image', 'file_id': name})
    runtime.document['edges'] = [
        {'id': name, 'source_card': name, 'source_port': 'image', 'target_card': 'image', 'target_port': 'image'}
        for name in ('one', 'two')
    ]
    runtime.document['input_order'] = {'image': {'image': ['one', 'two']}}
    async def save(request, revision):
        return await runtime.client.put(runtime.url, json={
            'request_id': request, 'expected_revision': revision, 'document': runtime.document,
        })
    assert (await save('candidates', 2)).status_code == 200
    card['input_bindings'] = [
        {'id': name, 'input_port': 'image', 'source': {'canvas_id': runtime.canvas_id, 'card_id': name, 'port_id': 'image', 'position': 0}}
        for name in ('one', 'two')
    ]
    rejected = await save('too-many', 3)
    assert rejected.status_code == 422, rejected.text
    assert 'REFERENCE_COUNT_EXCEEDED' in rejected.text

    card['input_bindings'].pop()
    card['config'].update(target_ratio='16:9', resolution_profile='high')
    assert (await save('one-adopted', 3)).status_code == 200
    await accept(runtime)
    changed = await runtime.client.patch(f'/api/v1/llm/models/{runtime.model_id}', json={
        'capability_profile': {'image_modes': {'edit': {'supported': False}}},
    })
    assert changed.status_code == 200, changed.text
    requests = []
    def provider(request):
        requests.append(request)
        return httpx.Response(200, json={'data': [{'b64_json': base64.b64encode(result_png(b'x')).decode()}]})
    async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as client:
        worker = TaskWorker(runtime.sessions, client=client)
        try:
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
        finally:
            worker.text_pool.shutdown(wait=False)
    assert len(requests) == 1 and requests[0].url.path == '/v1/images/edits'
    payload = json.loads(requests[0].content)
    assert payload['size'] == '2048x1152' and payload['n'] == 1
    assert [base64.b64decode(item['image_url'].split(',')[1]) for item in payload['images']] == [b'one']

    assert (await save('keep-existing', 4)).status_code == 200
    preview = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'image'})).json()['data']
    assert not preview['can_run']
    assert any(item['target'].get('path') == ['input_bindings', 'one'] for item in preview['diagnostics'])
    assert len(preview['input']['media']) == 1


@pytest.mark.asyncio
async def test_image_precheck_reports_actual_reference_capacity_without_truncation(runtime, image_storage, monkeypatch):
    from app.core.integrations.image_capabilities import ImageModelCapability, register_image_model_capability, clear_image_model_capability_overrides
    from app.models.studio_prompts_files_timeline import FileItem
    from app.services.studio.file_usages import upsert_file_usage
    await image_card(runtime, 1)
    async with runtime.sessions.begin() as db:
        db.add(FileItem(tenant_id='default', id='shared-image', name='shared', type='image', storage_key='files/shared.png', content_type='image/png'))
        await db.flush()
        await upsert_file_usage(db, file_id='shared-image', project_id=runtime.project_id, chapter_id=None, usage_kind='upload')
    runtime.document['cards'] += [{'id': name, 'type': 'content.image', 'file_id': 'shared-image'} for name in ('a', 'b')]
    runtime.document['edges'] = [{'id': name, 'source_card': name, 'source_port': 'image', 'target_card': 'image', 'target_port': 'image'} for name in ('a', 'b')]
    runtime.document['input_order'] = {'image': {'image': ['a', 'b']}}
    runtime.document['cards'][0]['prompt']['segments'] = [{'kind': 'reference', 'id': name, 'source': {'canvas_id': runtime.canvas_id, 'card_id': name, 'port_id': 'image', 'position': 0}} for name in ('a', 'b')]
    assert (await runtime.client.put(runtime.url, json={'request_id': 'capacity', 'expected_revision': 2, 'document': bind_document_prompts(runtime.document)})).status_code == 200
    register_image_model_capability(provider='openai', model_prefix='image-model', capability=ImageModelCapability(max_reference_images=1, supports_duplicate_reference_images=False))
    try:
        preview = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'image'})).json()['data']
        assert not preview['can_run']
        assert {'REFERENCE_COUNT_EXCEEDED', 'DUPLICATE_MEDIA_UNSUPPORTED'} <= {item['code'] for item in preview['diagnostics']}
        assert len(preview['input']['media']) == 2
        runtime.document['cards'][0]['prompt']['segments'].pop()
        runtime.document['cards'][0]['input_bindings'].pop()
        assert (await runtime.client.put(runtime.url, json={'request_id': 'subset-capacity', 'expected_revision': 3, 'document': bind_document_prompts(runtime.document)})).status_code == 200
        missing = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'image'})).json()['data']
        assert not missing['can_run']
        assert any(d['code'] == 'OUTPUT_MISSING' and d['target']['segment_id'] == 'a' for d in missing['diagnostics'])

        for error in (ClientError({'Error': {'Code': 'ServiceUnavailable'}}, 'HeadObject'),
                      RuntimeError('S3 未配置')):
            async def unavailable(*, key, failure=error):
                assert key == 'files/shared.png'
                raise failure

            with monkeypatch.context() as patch:
                patch.setattr(storage, 'get_file_info', unavailable)
                retry = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'image'})).json()['data']
                assert not retry['can_run'] and retry['preview_token'] is None
                assert [d['code'] for d in retry['diagnostics'] if 'run' in d['blocks']] == ['REFERENCE_STORAGE_UNAVAILABLE']
        image_storage['files/shared.png'] = (b'restored', 'image/png', {})
        valid = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'image'})).json()['data']
        assert valid['can_run'] and len(valid['input']['media']) == 1
        image_storage.pop('files/shared.png')
        stale = await runtime.client.post(runtime.url + '/runs', json={
            'request_id': 'missing-after-precheck', 'preview_token': valid['preview_token'],
        })
        assert stale.status_code == 409 and 'PREVIEW_STALE' in stale.text
    finally:
        clear_image_model_capability_overrides(provider='openai')


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['app-handler'], indirect=True)
async def test_third_download_failure_retains_two_unfinished_images_and_previous_current(runtime, image_storage):
    await image_card(runtime)
    from app.task_worker import TaskWorker
    calls = []
    failing = False
    def provider(request):
        calls.append(request)
        if request.method == 'POST':
            return httpx.Response(200, json={'data': [{'url': 'https://images.test/' + str(i)} for i in range(3)]})
        if failing and request.url.path == '/2':
            return httpx.Response(503)
        return httpx.Response(200, content=result_png(request.url.path.encode()), headers={'content-type': 'image/png'})
    async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as client:
        worker = TaskWorker(runtime.sessions, client=client)
        await accept(runtime)
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        before = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
        old = before['current_outputs']['image']
        failing = True
        accepted, _ = await accept(runtime, 'partial')
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        await worker.tick()
        worker.text_pool.shutdown(wait=False)
    state = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    node = next(run['nodes'][0] for run in state['runs'] if run['id'] == accepted['run_id'])
    assert node['status'] == 'failed' and len(node['outputs']) == 2
    assert node['result_set_id'] is None and not node['current_output_updated']
    assert state['current_outputs']['image'] == old
    assert len([call for call in calls if call.method == 'POST']) == 2
    assert len(image_storage) == 5
    for output in node['outputs']:
        usages = await runtime.client.get('/api/v1/studio/files/' + output['file_id'] + '')
        assert usages.status_code == 200, usages.text
        assert 'canvas_history' in usages.text
        deletion = await runtime.client.delete('/api/v1/studio/files/' + output['file_id'])
        assert deletion.status_code == 409, deletion.text
    card_response = await runtime.client.get(runtime.url + f"/runs/{accepted['run_id']}/nodes/{node['id']}/outputs/1/content")
    assert card_response.status_code == 200, card_response.text
    card = card_response.json()['data']
    assert card['origin']['incomplete'] and card['file_id'] == node['outputs'][1]['file_id']
    runtime.document['cards'].append(card)
    assert (await runtime.client.put(runtime.url, json={'request_id': 'save-unfinished', 'expected_revision': 2, 'document': runtime.document})).status_code == 200
    saved = (await runtime.client.get(runtime.url)).json()['data']['document']['cards'][-1]
    assert saved['origin'] == card['origin']
    assert (await runtime.client.get('/api/v1/studio/files/' + card['file_id'] + '')).text.count('canvas_content') == 1


@pytest.mark.asyncio
@pytest.mark.parametrize('with_reference,outcome', [(False, 'success'), (True, 'success'), (False, 'failed'), (False, 'unknown')])
async def test_kling_image_worker_uses_new_submit_and_task_query(runtime, image_storage, monkeypatch, with_reference, outcome):
    from datetime import timedelta

    from app.models.llm import Provider
    from app.models.studio_prompts_files_timeline import FileItem
    from app.services.studio.file_usages import upsert_file_usage
    from app.services.task_service import utcnow
    from app.task_worker import TaskWorker

    await image_card(runtime, 2)
    async with runtime.sessions.begin() as db:
        provider = await db.get(Provider, runtime.provider_id)
        root = 'https://frozen.test/gateway/v1' if with_reference else 'https://api-beijing.klingai.com/v1/'
        provider.provider_key, provider.base_url = 'kling', root
        model = await db.get(Model, runtime.model_id)
        model.name, model.capability_profile = 'kling-v3', None
        if with_reference:
            image_storage['files/references/one'] = (b'reference', 'image/png', {})
            db.add(FileItem(tenant_id='default', id='one', name='one', type='image', storage_key='files/references/one', content_type='image/png'))
            await db.flush()
            await upsert_file_usage(db, file_id='one', project_id=runtime.project_id, chapter_id=None, usage_kind='upload')
    card = runtime.document['cards'][0]
    card['config'].update(target_ratio='16:9', resolution_profile='high')
    if with_reference:
        runtime.document['cards'].append({'id': 'one', 'type': 'content.image', 'file_id': 'one'})
        runtime.document['edges'] = [{'id': 'one', 'source_card': 'one', 'source_port': 'image',
                                     'target_card': 'image', 'target_port': 'image'}]
        runtime.document['input_order'] = {'image': {'image': ['one']}}
        card['input_bindings'] = [{'id': 'one', 'input_port': 'image',
                                   'source': {'canvas_id': runtime.canvas_id, 'card_id': 'one', 'port_id': 'image', 'position': 0}}]
    saved = await runtime.client.put(runtime.url, json={'request_id': 'kling-image', 'expected_revision': 2, 'document': runtime.document})
    assert saved.status_code == 200, saved.text
    accepted, preview = await accept(runtime)
    calls = []
    def provider(request):
        calls.append(request)
        if request.method == 'POST':
            return httpx.Response(200, json={'code': 0, 'data': {} if outcome == 'unknown' else {'id': 'image-3'}})
        if request.url.host == 'results.test':
            return httpx.Response(200, content=result_png(b'image-result'), headers={'content-type': 'image/png'})
        task = {'id': 'image-3', 'status': 'processing'}
        if len(calls) > 2 and outcome == 'success':
            task.update(status='succeeded', outputs=[
                {'type': 'video', 'url': 'https://results.test/wrong.mp4'},
                {'type': 'image', 'url': 'https://results.test/main.png', 'watermark_url': 'https://results.test/marked.png'},
                {'type': 'image', 'url': 'https://results.test/second.png'},
            ])
        elif len(calls) > 2:
            task.update(status='failed', message='图像生成失败')
        return httpx.Response(200, json={'data': [{'id': 'other', 'status': 'failed'}, task]})
    async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as client:
        worker = TaskWorker(runtime.sessions, client=client)
        try:
            for seconds in (0, 10, 20):
                timestamp = utcnow() + timedelta(seconds=seconds)
                monkeypatch.setattr('app.task_worker.utcnow', lambda: timestamp)
                await worker.tick()
                await asyncio.gather(*worker.jobs.values())
        finally:
            worker.text_pool.shutdown(wait=False)
    prefix = '/gateway/v1' if with_reference else ''
    assert calls[0].url.path == prefix + '/image-generation/kling-3.0'
    assert calls[0].headers['Authorization'] == 'Bearer private-secret'
    body = json.loads(calls[0].content)
    assert body['settings'] == {'n': 2, 'resolution': '2k', 'aspect_ratio': '16:9'}
    assert body['contents'][0] == {'type': 'prompt', 'text': preview['input']['text']}
    assert body['contents'][1:] == ([{'type': 'refer_image', 'url': 'cmVmZXJlbmNl'}] if with_reference else [])
    state = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    node = state['runs'][0]['nodes'][0]
    if outcome == 'unknown':
        assert node['stage'] == 'submission_unknown' and len(calls) == 1
    else:
        assert [(call.method, call.url.path, call.url.params.get('task_ids')) for call in calls[:3]] == [
            ('POST', prefix + '/image-generation/kling-3.0', None),
            ('GET', prefix + '/tasks', 'image-3'),
            ('GET', prefix + '/tasks', 'image-3'),
        ]
        if outcome == 'success':
            assert node['status'] == 'succeeded', node['error_message']
            assert sorted(call.url.path for call in calls[3:]) == ['/main.png', '/second.png']
            assert image_storage['generated/' + accepted['task_ids'][0] + '/0'][0] == result_png(b'image-result')
        else:
            assert node['status'] == 'failed', node
            assert '图像生成失败' in node['error_message']


@pytest.mark.asyncio
async def test_remote_image_submission_and_every_poll_use_current_credentials(runtime, image_storage, monkeypatch):
    from app.models.llm import Provider
    from app.task_worker import TaskWorker
    await image_card(runtime, 1)
    async with runtime.sessions.begin() as db:
        provider = await db.get(Provider, runtime.provider_id)
        provider.provider_key = 'vidu'
    accepted, preview = await accept(runtime)
    async with runtime.sessions.begin() as db:
        provider = await db.get(Provider, runtime.provider_id)
        provider.api_key = 'changed-secret'
        model = await db.get(Model, runtime.model_id)
        model.params = {'seed': 44}
    runtime.document['cards'][0]['config']['count'] = 2
    assert (await runtime.client.put(runtime.url, json={'request_id': 'edit-during-run', 'expected_revision': 2, 'document': runtime.document})).status_code == 200
    calls = []
    def provider(request):
        calls.append(request)
        assert request.url.host == 'frozen.test'
        assert request.headers['Authorization'] == 'Token changed-secret'
        if request.method == 'POST':
            assert json.loads(request.content)['model'] == 'image-model'
            assert json.loads(request.content)['prompt'] == preview['input']['text']
            return httpx.Response(200, json={'task_id': 'remote-image'})
        if len(calls) == 2:
            return httpx.Response(200, json={'state': 'processing'})
        return httpx.Response(200, json={'state': 'success', 'creations': [{'b64_json': base64.b64encode(result_png(b'x')).decode()}]})
    async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as client:
        worker = TaskWorker(runtime.sessions, client=client)
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        from datetime import timedelta
        from app.services.task_service import utcnow
        later = utcnow() + timedelta(seconds=10)
        monkeypatch.setattr('app.task_worker.utcnow', lambda: later)
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        worker.text_pool.shutdown(wait=False)
    assert [request.method for request in calls] == ['POST', 'GET', 'GET']
    assert calls[1].url.path == calls[2].url.path == '/v1/ent/v2/tasks/remote-image/creations'
    state = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    node = next(run['nodes'][0] for run in state['runs'] if run['id'] == accepted['run_id'])
    assert node['status'] == 'succeeded', node
    assert len(node['outputs']) == 1 and not node['current_output_updated']
    assert state['current_outputs'] == {}
    assert 'private-secret' not in str(state)


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['app-handler'], indirect=True)
async def test_new_complete_images_replace_whole_set_and_prior_order_remains_in_history(runtime, image_storage):
    from app.task_worker import TaskWorker
    await image_card(runtime)
    calls = []
    def provider(request):
        body = json.loads(request.content)
        calls.append(body)
        return httpx.Response(200, json={'data': [{'b64_json': base64.b64encode(result_png(f"run{len(calls)}-{i}".encode())).decode()} for i in range(body['n'])]})
    async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as client:
        worker = TaskWorker(runtime.sessions, client=client)
        first, _ = await accept(runtime)
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        old = (await runtime.client.get(runtime.url + '/runtime')).json()['data']['current_outputs']['image']
        runtime.document['cards'][0]['config']['count'] = 1
        assert (await runtime.client.put(runtime.url, json={'request_id': 'count-one', 'expected_revision': 2, 'document': runtime.document})).status_code == 200
        second, _ = await accept(runtime, 'replace')
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        worker.text_pool.shutdown(wait=False)
    state = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    assert len(state['current_outputs']['image']) == 1
    assert state['current_outputs']['image'][0]['result_set_id'] != old[0]['result_set_id']
    history = next(run['nodes'][0] for run in state['runs'] if run['id'] == first['run_id'])
    assert [item['file_id'] for item in history['outputs']] == [item['file_id'] for item in old]
    assert len(history['outputs']) == 3
    assert next(run['nodes'][0] for run in state['runs'] if run['id'] == second['run_id'])['current_output_updated']
    # 复建第二轮同时用过旧输出作普通参考的历史关系，原件仍须按同一历史版本确认。
    from app.models.task import TaskInput
    from app.services.studio.file_usages import upsert_file_usage

    key = old[0]['file_id']
    consumer = next(run['nodes'][0] for run in state['runs'] if run['id'] == second['run_id'])
    async with runtime.sessions.begin() as db:
        db.add(TaskInput(task_id=second['task_ids'][0], role_path='reference_images', ordinal=0, file_id=key))
        await upsert_file_usage(db, file_id=key, project_id=runtime.project_id, chapter_id=None,
                                usage_kind='canvas_run', source_ref=f'{runtime.canvas_id}:{consumer["id"]}')
    path = '/api/v1/studio/files/' + key
    detail = (await runtime.client.get(path)).json()['data']
    assert detail['usage_status'] == 'history' and detail['history_eligibility'] == 'eligible', detail
    assert detail['can_request_deletion'] and detail['deletion_revision'], detail
    assert (await runtime.client.delete(path)).status_code == 409
    assert (await runtime.client.delete(path, params={
        'project_id': runtime.project_id, 'confirmed_revision': detail['deletion_revision'],
    })).status_code == 200
    assert len(calls) == 2


@pytest.mark.asyncio
@pytest.mark.parametrize('response', [{'data': [{'url': 'https://images.test/0'}]}, {'data': [{'url': 'https://images.test/0'}, {}, {'url': 'https://images.test/2'}]}])
async def test_malformed_image_results_fail_without_partial_formal_publication(runtime, image_storage, response):
    from app.task_worker import TaskWorker
    await image_card(runtime)
    calls = []
    def provider(request):
        calls.append(request)
        return httpx.Response(200, json=response)
    async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as client:
        worker = TaskWorker(runtime.sessions, client=client)
        await accept(runtime)
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        await worker.tick()
        worker.text_pool.shutdown(wait=False)
    state = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    node = state['runs'][0]['nodes'][0]
    assert node['status'] == 'failed' and node['result_set_id'] is None
    assert node['outputs'] == [] and state['current_outputs'] == {}
    assert len(calls) == 1 and image_storage == {}


@pytest.mark.asyncio
@pytest.mark.parametrize('partial', [False, True])
async def test_downstream_image_three_request_contains_only_the_third_model_result(runtime, image_storage, partial):
    from app.task_worker import TaskWorker
    await image_card(runtime)
    calls = []
    def provider(request):
        body = json.loads(request.content)
        calls.append(body)
        if partial and len(calls) == 2:
            return httpx.Response(200, json={'data': [{'b64_json': base64.b64encode(data).decode()}
                for data in (result_png(b'new'), result_png(b'broken')[:40], result_png(b'unwritten'))]})
        values = [b'first', b'second', b'third'] if len(calls) == 1 else [b'consumer']
        return httpx.Response(200, json={'data': [{'b64_json': base64.b64encode(result_png(value)).decode()} for value in values]})
    async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as client:
        worker = TaskWorker(runtime.sessions, client=client)
        await accept(runtime)
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        if partial:
            failed, _ = await accept(runtime, 'incomplete')
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
            state = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
            node = next(run['nodes'][0] for run in state['runs'] if run['id'] == failed['run_id'])
            assert node['status'] == 'failed' and len(node['outputs']) == 1
        reference = {'canvas_id': runtime.canvas_id, 'card_id': 'image', 'port_id': 'image', 'position': 2}
        runtime.document['cards'].append({'id': 'consumer', 'type': 'model.image', 'model_id': runtime.model_id, 'config': {'count': 1},
            'prompt': {'segments': [{'kind': 'text', 'id': 'literal', 'text': '图片3 [media:1] '}, {'kind': 'reference', 'id': 'third', 'source': reference}, {'kind': 'reference', 'id': 'third-again', 'source': reference}]}})
        runtime.document['edges'] = [{'id': 'models', 'source_card': 'image', 'source_port': 'image', 'target_card': 'consumer', 'target_port': 'image'}]
        runtime.document['input_order'] = {'consumer': {'image': ['models']}}
        assert (await runtime.client.put(runtime.url, json={'request_id': 'downstream', 'expected_revision': 2, 'document': bind_document_prompts(runtime.document)})).status_code == 200
        preview = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'consumer'})).json()['data']
        assert preview['can_run'] and len(preview['input']['media']) == 1
        assert preview['input']['mapping'][0]['token'] == '@图片3'
        assert preview['input']['mapping'][0]['media_position'] == 1
        assert (await runtime.client.post(runtime.url + '/runs', json={'request_id': 'consumer', 'preview_token': preview['preview_token']})).status_code == 200
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        worker.text_pool.shutdown(wait=False)
    assert len(calls) == (3 if partial else 2)
    assert calls[-1]['prompt'] == preview['input']['text'] == '图片3 [media:1] image 1image 1'
    assert [base64.b64decode(item['image_url'].split(',')[1]) for item in calls[-1]['images']] == [result_png(b'third')]


@pytest.mark.asyncio
async def test_image_v2_independent_adoption_freezes_text_and_selected_image_order(runtime, image_storage):
    """Only explicitly adopted v2 bindings reach the image provider, in receiver order."""
    from app.models.studio_prompts_files_timeline import FileItem
    from app.services.studio.file_usages import upsert_file_usage
    from app.task_worker import TaskWorker
    await image_card(runtime, 1)
    async with runtime.sessions.begin() as db:
        for name in ('a', 'b', 'unused'):
            image_storage['files/' + name] = (name.encode(), 'image/png', {})
            db.add(FileItem(tenant_id='default', id=name, name=name, type='image', storage_key='files/' + name, content_type='image/png'))
        await db.flush()
        for name in ('a', 'b', 'unused'):
            await upsert_file_usage(db, file_id=name, project_id=runtime.project_id, chapter_id=None, usage_kind='upload')
    document = runtime.document
    document['cards'] += [{'id': name, 'type': 'content.image', 'file_id': name} for name in ('a', 'b', 'unused')]
    document['cards'].append({'id': 'text', 'type': 'content.text', 'text': 'Literal 图片3 [media:1]'})
    document['edges'] = [{'id': name, 'source_card': name, 'source_port': 'text' if name == 'text' else 'image',
        'target_card': 'image', 'target_port': 'text' if name == 'text' else 'image'} for name in ('a', 'b', 'unused', 'text')]
    document['input_order'] = {'image': {'image': ['a', 'b', 'unused'], 'text': ['text']}}
    document['cards'][0]['input_bindings'] = [{'id': name, 'input_port': 'text' if name == 'text' else 'image',
        'source': {'canvas_id': runtime.canvas_id, 'card_id': name, 'port_id': 'text' if name == 'text' else 'image', 'position': 0}}
        for name in ('b', 'text', 'a')]
    document['cards'][0]['prompt']['segments'].extend([
        {'id': 'newline', 'kind': 'text', 'text': '\n'},
        {'id': 'placed', 'kind': 'reference', 'binding_id': 'text'},
    ])
    saved = await runtime.client.put(runtime.url, json={'request_id': 'v2-inputs', 'expected_revision': 2, 'document': document})
    assert saved.status_code == 200, saved.text
    accepted, preview = await accept(runtime)
    assert [item['file_id'] for item in preview['input']['media']] == ['b', 'a']
    assert preview['input']['text'] == 'Frozen prompt\nLiteral 图片3 [media:1]'
    assert [item['source']['card_id'] for item in preview['input']['used']] == ['b', 'text', 'a']
    calls = []
    def provider(request):
        calls.append(json.loads(request.content))
        return httpx.Response(200, json={'data': [{'b64_json': base64.b64encode(result_png(b'x')).decode()}]})
    async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as client:
        worker = TaskWorker(runtime.sessions, client=client)
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        worker.text_pool.shutdown(wait=False)
    assert calls[0]['prompt'] == preview['input']['text']
    assert [base64.b64decode(item['image_url'].split(',')[1]) for item in calls[0]['images']] == [b'b', b'a']
    state = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    assert state['runs'][0]['nodes'][0]['status'] == 'succeeded'
    assert state['runs'][0]['id'] == accepted['run_id']


@pytest.mark.asyncio
async def test_image_cancel_reopen_keeps_prior_outputs_and_never_adopts_late_results(runtime, image_storage):
    """Image cancellation remains observable through runtime after leaving the request."""
    from app.task_worker import TaskWorker
    await image_card(runtime, 1)
    started, release = asyncio.Event(), asyncio.Event()
    calls = []
    async def provider(request):
        calls.append(request)
        if len(calls) == 2:
            started.set()
            await release.wait()
        return httpx.Response(200, json={'data': [{'b64_json': base64.b64encode(result_png(b'x')).decode()}]})
    async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as client:
        worker = TaskWorker(runtime.sessions, client=client)
        await accept(runtime)
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        before = (await runtime.client.get(runtime.url + '/runtime')).json()['data']['current_outputs']
        second, _ = await accept(runtime, 'cancel-image')
        await worker.tick()
        try:
            await asyncio.wait_for(started.wait(), 5)
            response = await runtime.client.post(runtime.url + f"/runs/{second['run_id']}/cancel")
            assert response.status_code == 200, response.text
            reopened = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
            node = next(run['nodes'][0] for run in reopened['runs'] if run['id'] == second['run_id'])
            assert node['stage'] == 'cancelling'
            assert reopened['current_outputs'] == before
        finally:
            release.set()
            await asyncio.gather(*worker.jobs.values())
            await worker.tick()
            worker.text_pool.shutdown(wait=False)
    state = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    node = next(run['nodes'][0] for run in state['runs'] if run['id'] == second['run_id'])
    assert node['status'] == 'cancelled' and not node['current_output_updated']
    assert state['current_outputs'] == before
    assert len(calls) == 2


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['app-handler'], indirect=True)
async def test_image_current_position_missing_does_not_fallback_and_saved_product_stays_fixed(runtime, image_storage):
    from app.task_worker import TaskWorker
    await image_card(runtime)
    def provider(request):
        count = json.loads(request.content)['n']
        return httpx.Response(200, json={'data': [{'b64_json': base64.b64encode(result_png(str(i).encode())).decode()} for i in range(count)]})
    async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as client:
        worker = TaskWorker(runtime.sessions, client=client)
        first, _ = await accept(runtime)
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        original = (await runtime.client.get(runtime.url + '/runtime')).json()['data']['runs'][0]['nodes'][0]
        copy = (await runtime.client.get(runtime.url + f"/runs/{first['run_id']}/nodes/{original['id']}/outputs/2/content")).json()['data']
        document = runtime.document
        document['cards'] += [copy, {'id': 'consumer', 'type': 'model.image', 'model_id': runtime.model_id,
            'input_bindings': [{'id': 'third', 'input_port': 'image', 'source': {'canvas_id': runtime.canvas_id, 'card_id': 'image', 'port_id': 'image', 'position': 2}}]}]
        document['edges'] = [{'id': 'candidate', 'source_card': 'image', 'source_port': 'image', 'target_card': 'consumer', 'target_port': 'image'}]
        document['input_order'] = {'consumer': {'image': ['candidate']}}
        document['cards'][0]['config']['count'] = 1
        assert (await runtime.client.put(runtime.url, json={'request_id': 'save-fixed-and-consumer', 'expected_revision': 2, 'document': document})).status_code == 200
        await accept(runtime, 'shorter-result')
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        worker.text_pool.shutdown(wait=False)
    compiled = (await runtime.client.get(runtime.url + '/cards/consumer/compile')).json()['data']
    assert not compiled['can_run'] and not compiled['media']
    assert any(issue['code'] == 'OUTPUT_MISSING' and issue['target']['path'] == ['input_bindings', 'third'] for issue in compiled['diagnostics'])
    reopened = (await runtime.client.get(runtime.url)).json()['data']['document']
    selected = next(card for card in reopened['cards'] if card['id'] == 'consumer')
    assert selected['input_bindings'][0]['source']['position'] == 2
    fixed = (await runtime.client.get(runtime.url + '/cards/' + copy['id'] + '/outputs')).json()['data']['outputs'][0]
    assert fixed['file_id'] == original['outputs'][2]['file_id']
    assert (await runtime.client.delete('/api/v1/studio/files/' + fixed['file_id'])).status_code == 409


@pytest.mark.asyncio
async def test_withdrawn_published_file_keeps_output_identity_and_result_pointer(runtime, image_storage):
    await image_card(runtime, count=1)
    await accept(runtime)
    from app.task_worker import TaskWorker
    from app.models.studio import FileItem
    from app.services.task_service import utcnow
    async with httpx.AsyncClient(transport=httpx.MockTransport(lambda _: httpx.Response(200,
            json={'data': [{'b64_json': base64.b64encode(result_png(b'image')).decode()}]}))) as client:
        worker = TaskWorker(runtime.sessions, client=client)
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        worker.text_pool.shutdown(wait=False)
    before = (await runtime.client.get(runtime.url + '/runtime')).json()['data']['current_outputs']['image'][0]
    async with runtime.sessions.begin() as db:
        file = await db.get(FileItem, before['file_id'])
        file.delete_requested_at = utcnow()
    after = (await runtime.client.get(runtime.url + '/runtime')).json()['data']['current_outputs']['image'][0]
    assert not after['available'] and after['file_id'] is None
    assert (after['source'], after['result_set_id'], after['basis_current']) == (before['source'], before['result_set_id'], before['basis_current'])


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['app-handler'], indirect=True)
@pytest.mark.parametrize('revoke', ['membership', 'project'])
async def test_image_revoke_while_downloading_preserves_only_registered_history(runtime, image_storage, revoke):
    """第 2 张返回前失去资格，第 1 张仍受保护，第 3 张不能取回。"""
    from app.core.identity import InvalidMembership, SingleUserIdentityProvider, TenantMembership
    from app.core.permissions import ProjectAccess, ProjectPermissionPolicy
    from app.task_worker import TaskWorker

    class Grant(ProjectPermissionPolicy):
        level = ProjectAccess.OPERATE

        async def access_for(self, principal, project_id):
            return self.level

    class Membership(SingleUserIdentityProvider):
        active = True

        async def resolve(self, **binding):
            if not self.active:
                raise InvalidMembership
            user = await super().resolve(**binding)
            return user.model_copy(update={"membership": TenantMembership(tenant_id="default", is_tenant_admin=False)})

    member = Membership()
    grant = Grant()
    downloads = []
    submissions = 0

    def provider(request):
        nonlocal submissions
        if request.method == 'POST':
            submissions += 1
            return httpx.Response(200, json={'data': [{'url': f'https://images.test/{i}'} for i in range(3)]})
        downloads.append(request.url.path)
        if request.url.path == '/1':
            if revoke == 'membership':
                member.active = False
            else:
                grant.level = ProjectAccess.NONE
        return httpx.Response(200, content=result_png(request.url.path.encode()), headers={'content-type': 'image/png'})

    await image_card(runtime)
    await accept(runtime)
    async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as client:
        worker = TaskWorker(runtime.sessions, client=client, identity_provider=member, policy=grant)
        try:
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
            member.active = True
            grant.level = ProjectAccess.OPERATE
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
        finally:
            worker.text_pool.shutdown(wait=False)
    assert downloads == ['/0', '/1']
    assert submissions == 1
    state = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    node = state['runs'][0]['nodes'][0]
    assert node['status'] == 'failed' and not node['current_output_updated']
    assert len(node['outputs']) == 1
    file_url = '/api/v1/studio/files/' + node['outputs'][0]['file_id']
    assert (await runtime.client.get(file_url + '/download')).content == result_png(b'/0')
    assert (await runtime.client.delete(file_url)).status_code == 409


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['independent'], indirect=True)
@pytest.mark.parametrize('withdraw', ['before', 'during', None])
async def test_independent_author_can_read_own_generated_image(runtime, image_storage, withdraw):
    """自由画布作者无需管理员资格，仍可再读自己的合法成果。"""
    from app.api.identity import get_identity_provider
    from app.api.permissions import get_permission_policy
    from app.api.v1.routes.studio.files import router
    from app.core.identity import SingleUserIdentityProvider, TenantMembership
    from app.task_worker import TaskWorker
    from app.core.permissions import ProjectAccess, ProjectPermissionPolicy

    class ProjectGrant(ProjectPermissionPolicy):
        level = ProjectAccess.OPERATE

        async def access_for(self, principal, project_id):
            return self.level if project_id == runtime.project_id else ProjectAccess.NONE

    class Author(SingleUserIdentityProvider):
        async def current(self):
            admin = await super().current()
            member = TenantMembership(tenant_id='default', is_tenant_admin=False)
            return admin.model_copy(update={'membership': member})

    member, policy = Author(), ProjectGrant()
    runtime.app.include_router(router, prefix='/files')
    runtime.app.dependency_overrides[get_identity_provider] = lambda: member
    runtime.app.dependency_overrides[get_permission_policy] = lambda: policy
    await image_card(runtime, 1)
    picture = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5S0AAAAASUVORK5CYII=')
    uploaded = await runtime.client.post('/files/upload', files={'file': ('ref.png', picture, 'image/png')},
                                         data={'project_id': runtime.project_id})
    assert uploaded.status_code == 201, uploaded.text
    doc = runtime.document
    doc['cards'].append({'id': 'ref', 'type': 'content.image', 'file_id': uploaded.json()['data']['id']})
    doc['edges'] = [{'id': 'e', 'source_card': 'ref', 'source_port': 'image', 'target_card': 'image', 'target_port': 'image'}]
    doc['input_order'] = {'image': {'image': ['e']}}
    doc['cards'][0]['input_bindings'] = [{'id': 'used', 'input_port': 'image', 'source': {
        'canvas_id': runtime.canvas_id, 'card_id': 'ref', 'port_id': 'image', 'position': 0}}]
    saved = await runtime.client.put(runtime.url, json={'request_id': 'refs', 'expected_revision': 2, 'document': doc})
    assert saved.status_code == 200, saved.text
    await accept(runtime)
    calls = []
    if withdraw == 'before':
        policy.level = ProjectAccess.NONE

    def provider(request):
        calls.append(request)
        if withdraw == 'during':
            policy.level = ProjectAccess.NONE
        return httpx.Response(200, json={'data': [{'b64_json': base64.b64encode(result_png(b'x')).decode()}]})

    async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as client:
        worker = TaskWorker(runtime.sessions, client=client, identity_provider=member, policy=policy)
        try:
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
        finally:
            worker.text_pool.shutdown(wait=False)
    state = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    node = state['runs'][0]['nodes'][0]
    assert len(calls) == (0 if withdraw == 'before' else 1)
    if calls:
        reference, = json.loads(calls[0].content)['images']
        assert base64.b64decode(reference['image_url'].split(',', 1)[1]) == picture
    if withdraw:
        assert node['status'] == 'failed' and not node['outputs'], node
        return
    assert node['status'] == 'succeeded', node
    file_id = node['outputs'][0]['file_id']
    assert (await runtime.client.get('/files/' + file_id + '/download')).content == result_png(b'x')


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['mysql-first-run'], indirect=True)
async def test_mysql_two_requests_compete_for_one_image_generation(runtime, image_storage):
    from app.task_worker import TaskWorker

    await image_card(runtime)
    preview = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'image'})).json()['data']
    commands = [{'request_id': key, 'preview_token': preview['preview_token']} for key in ('first', 'second')]
    responses = await asyncio.gather(*(runtime.client.post(runtime.url + '/runs', json=body) for body in commands))
    assert sorted(response.status_code for response in responses) == [200, 409]
    busy = next(response.json()['detail'] for response in responses if response.status_code == 409)
    accepted = next(response.json()['data'] for response in responses if response.status_code == 200)
    assert busy['code'] == 'RUN_SCOPE_BUSY' and busy['target']['run_id'] == accepted['run_id']
    calls = []

    def provider(request):
        calls.append((request.method, json.loads(request.content)))
        return httpx.Response(200, json={'data': [{'b64_json': base64.b64encode(result_png(value)).decode()}
                                                   for value in (b'first', b'second', b'third')]})

    async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as client:
        worker = TaskWorker(runtime.sessions, client=client)
        try:
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
        finally:
            worker.text_pool.shutdown(wait=False)
    assert calls == [('POST', {'prompt': 'Frozen prompt', 'model': 'image-model', 'size': '1024x1024',
                               'n': 3, 'response_format': 'url'})]
    history = (await runtime.client.get(runtime.url + '/runtime')).json()['data']['runs']
    assert len(history) == 1 and history[0]['lifecycle'] == 'finished'
    node, = history[0]['nodes']
    assert node['status'] == 'succeeded'
    assert [item['source']['position'] for item in node['outputs']] == [0, 1, 2]
    next_run, _ = await accept(runtime, 'after-terminal')
    assert next_run['run_id'] != accepted['run_id']


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['independent', 'mysql-first-run'], indirect=True)
async def test_image_history_keeps_prior_order_until_effective_prompt_restored(runtime, image_storage):
    """三轮生成分别验证首发、改稿仅入历史、改回原值并改名后再发布。"""
    from app.task_worker import TaskWorker
    await image_card(runtime, 2)
    calls = []

    def provider(request):
        calls.append(json.loads(request.content)['prompt'])
        return httpx.Response(200, json={'data': [
            {'b64_json': base64.b64encode(result_png(f'{len(calls)}-{index}'.encode())).decode()} for index in range(2)]})

    async def edit(text, revision):
        card = runtime.document['cards'][0]
        runtime.document['display_titles'] = {'card:image': f'改名{revision}'}
        card['prompt']['segments'][0]['text'] = text
        saved = await runtime.client.put(runtime.url, json={
            'request_id': f'edit-{revision}', 'expected_revision': revision, 'document': runtime.document})
        assert saved.status_code == 200, saved.text

    async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as client:
        worker = TaskWorker(runtime.sessions, client=client)
        try:
            for index in range(3):
                receipt, preview = await accept(runtime, f'round-{index}')
                if index == 1:
                    await edit('第二稿', 2)
                if index == 2:
                    await edit('第三稿', 3)
                    await edit('第二稿', 4)
                await worker.tick()
                await asyncio.gather(*worker.jobs.values())
                state = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
                run = next(item for item in state['runs'] if item['id'] == receipt['run_id'])
                node, = run['nodes']
                assert node['status'] == 'succeeded', node
                assert node['basis']['input']['text'] == preview['input']['text'] == calls[index]
                assert node['current_output_updated'] is (index != 1)
                assert [item['source']['position'] for item in node['outputs']] == [0, 1]
                ids = [item['file_id'] for item in node['outputs']]
                if index == 0:
                    original = ids
                else:
                    assert set(ids).isdisjoint(original)
                assert [item['file_id'] for item in state['current_outputs']['image']] == (original if index == 1 else ids)
        finally:
            worker.text_pool.shutdown(wait=False)
    assert calls == ['Frozen prompt', 'Frozen prompt', '第二稿']


@pytest.mark.asyncio
async def test_truncated_single_image_keeps_previous_output(runtime, image_storage):
    from app.task_worker import TaskWorker
    await image_card(runtime, 1)
    png = result_png(b'valid')
    outputs = iter((png, png[:40]))

    def provider(request):
        return httpx.Response(200, json={'data': [{'b64_json': base64.b64encode(next(outputs)).decode()}]})

    async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as client:
        worker = TaskWorker(runtime.sessions, client=client)
        for name in ('valid', 'broken'):
            run, _ = await accept(runtime, name)
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
            state = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
            if name == 'valid':
                original = state['current_outputs']
                assert original['image']
        worker.text_pool.shutdown(wait=False)
    failed = next(item['nodes'][0] for item in state['runs'] if item['id'] == run['run_id'])
    assert failed['status'] == 'failed' and failed['outputs'] == []
    assert state['current_outputs'] == original
