"""Video routing preserves saved reference choices when only a subset fits the selected request."""
import asyncio
import base64
import json

import httpx
import pytest

from app.api.v1.routes.studio.files import router
from app.models.llm import Model, Provider
from app.task_worker import TaskWorker
from tests.test_generation_canvas_images import image_storage  # noqa: F401
from tests.test_generation_canvas_runs import runtime  # noqa: F401


@pytest.mark.asyncio
async def test_kling_omni_submits_subject_without_the_saved_first_frame(runtime, image_storage):
    runtime.app.include_router(router, prefix='/files')
    file_ids = []
    for name in ('first', 'subject'):
        upload = await runtime.client.post('/files/upload', files={'file': (name + '.png', name.encode(), 'image/png')},
            data={'project_id': runtime.project_id, 'usage_kind': 'canvas_upload', 'source_ref': runtime.canvas_id})
        assert upload.status_code == 201, upload.text
        file_ids.append(upload.json()['data']['id'])
    async with runtime.sessions.begin() as db:
        model = await db.get(Model, runtime.model_id)
        model.category, model.name = 'video', 'kling-3.0'
        (await db.get(Provider, runtime.provider_id)).provider_key = 'kling'
        db.add(Model(id='turbo', name='kling-3.0-turbo', category='video', provider_id=runtime.provider_id))
    sources = {name: {'canvas_id': runtime.canvas_id, 'card_id': name, 'port_id': 'image', 'position': 0}
               for name in ('first', 'subject')}
    card = {'id': 'video', 'type': 'model.video', 'model_id': runtime.model_id, 'config': {'ratio': '16:9', 'seconds': 5},
            'input_bindings': [{'id': 'opening', 'input_port': 'first_frame', 'source': sources['first']},
                               {'id': 'character', 'input_port': 'subject_image', 'subject_name': '沈雁秋', 'source': sources['subject']}],
            'prompt': {'segments': [
                {'id': 'first-ref', 'kind': 'instruction', 'command': '首帧参考',
                 'references': [{'kind': 'reference', 'id': 'opening-ref', 'source': sources['first'], 'binding_id': 'opening'}]},
                {'id': 'subject-ref', 'kind': 'reference', 'source': sources['subject'], 'binding_id': 'character'},
                {'id': 'body', 'kind': 'text', 'text': '回头'},
            ]}}
    first_image = {'canvas_id': runtime.canvas_id, 'card_id': 'first-image', 'port_id': 'image', 'position': 0}
    subject_image = {'canvas_id': runtime.canvas_id, 'card_id': 'subject-image', 'port_id': 'image', 'position': 0}
    doc = runtime.document
    doc.update(cards=[
        {'id': 'first-image', 'type': 'content.image', 'file_id': file_ids[0]},
        {'id': 'subject-image', 'type': 'content.image', 'file_id': file_ids[1]},
        {'id': 'first', 'type': 'reference.character', 'name': '沈雁秋',
         'image_binding': {'source': first_image, 'file_id': file_ids[0]}},
        {'id': 'subject', 'type': 'reference.character', 'name': '沈雁秋',
         'image_binding': {'source': subject_image, 'file_id': file_ids[1]}},
        card,
    ], edges=[
        {'id': 'first-image-edge', 'source_card': 'first-image', 'source_port': 'image', 'target_card': 'first', 'target_port': 'image_source'},
        {'id': 'subject-image-edge', 'source_card': 'subject-image', 'source_port': 'image', 'target_card': 'subject', 'target_port': 'image_source'},
        *[{'id': name, 'source_card': name, 'source_port': 'image', 'target_card': 'video', 'target_port': binding['input_port']}
          for name, binding in zip(sources, card['input_bindings'])],
    ], input_order={'first': {'image_source': ['first-image-edge']}, 'subject': {'image_source': ['subject-image-edge']},
                    'video': {'first_frame': ['first'], 'subject_image': ['subject']}})
    response = await runtime.client.put(runtime.url, json={'expected_revision': 1, 'request_id': 'save-combination', 'document': doc})
    assert response.status_code == 200, response.text

    async def precheck():
        result = await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'video'})
        assert result.status_code == 200, result.text
        return result.json()['data']

    preview = await precheck()
    repeated = await precheck()
    assert preview['can_run'], preview['diagnostics']
    assert preview['diagnostics'] == repeated['diagnostics']
    warning, = [d for d in preview['diagnostics'] if d['code'] == 'VIDEO_REFERENCE_COMBINATION_OMITTED']
    assert warning['target']['path'] == ['input_bindings', 'opening']
    assert not warning['blocks']
    assert preview['input']['video_media']['frames']['first'] is None
    assert preview['input']['video_media']['subjects'][0]['media'][0]['file_id'] == file_ids[1]
    assert preview['input']['text'].splitlines()[0] == '@沈雁秋回头'

    accepted = await runtime.client.post(runtime.url + '/runs', json={'preview_token': preview['preview_token'], 'request_id': 'run-combination'})
    assert accepted.status_code == 200, accepted.text
    requests = []
    def capture(request):
        requests.append(request)
        return httpx.Response(200, json={'code': 0, 'data': {'id': 'combined-video'}})
    async with httpx.AsyncClient(transport=httpx.MockTransport(capture)) as client:
        worker = TaskWorker(runtime.sessions, client=client)
        try:
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
        finally:
            worker.text_pool.shutdown(wait=False)
    request, = requests
    assert request.url.path.endswith('/omni-video/kling-3.0-omni')
    body = json.loads(request.content)
    prompt, image = body['contents']
    assert image == {'type': 'refer_image', 'id': 'image_1',
                     'url': 'data:image/png;base64,' + base64.b64encode(b'subject').decode()}
    assert '@沈雁秋回头' in prompt['text'] and '@image_1' in prompt['text']
    assert '@image_2' not in prompt['text']
    assert body['settings']['resolution'] == '720p' and body['settings']['duration'] == 5
    reopened = (await runtime.client.get(runtime.url)).json()['data']['document']
    assert [item['id'] for item in reopened['cards'][-1]['input_bindings']] == ['opening', 'character']
    assert [item['id'] for item in reopened['cards'][-1]['prompt']['segments']] == ['first-ref', 'subject-ref', 'body']
    reopened['cards'][-1]['model_id'] = 'turbo'
    swapped = await runtime.client.put(runtime.url, json={'expected_revision': 2, 'request_id': 'switch-to-first-frame', 'document': reopened})
    assert swapped.status_code == 200, swapped.text
    current = await precheck()
    assert current['input']['video_media']['frames']['first']['file_id'] == file_ids[0]
    assert current['input']['video_media']['subjects'] == []
    assert any(d['code'] == 'VIDEO_REFERENCE_UNAVAILABLE' for d in current['diagnostics'])
    assert any(d['code'] == 'DUPLICATE_REFERENCE_NAME' and d['target']['card_id'] == 'first'
               for d in current['diagnostics'])
