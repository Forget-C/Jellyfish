"""Discover selectable models from a standard MCP client."""
import asyncio
import base64
import json
import subprocess

import httpx
import pytest
from tests.test_generation_canvas_images import result_png
import pytest_asyncio

from app import dependencies
from app.models.llm import Model, Provider
from app.core import storage
from app.task_worker import TaskWorker
from tests.canvas_prompt_fixtures import bind_document_prompts
from tests.test_canvas_mcp_generation_runs import create_mcp_app, invoke, mcp_connection
from tests.test_generation_canvas_images import image_storage  # noqa: F401
from tests.test_generation_canvas_runs import runtime  # noqa: F401


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['independent'], indirect=True)
async def test_mcp_discovers_available_models_before_creating_a_canvas(runtime, monkeypatch):
    monkeypatch.setattr(dependencies, 'async_session_maker', runtime.sessions)
    async with runtime.sessions.begin() as db:
        db.add(Provider(tenant_id='default', id='ready-video', provider_key='volcengine', name='video',
                        base_url='https://video.test/v1', api_key='video-secret'))
        db.add(Provider(tenant_id='default', id='disabled-video', provider_key='volcengine', name='disabled',
                        status='disabled', base_url='https://video.test/v1', api_key='disabled-secret'))
        await db.flush()
        db.add_all([
            Model(id='video-a', name='doubao-seedance-a', category='video', provider_id='ready-video'),
            Model(id='video-b', name='doubao-seedance-b', category='video', provider_id='ready-video'),
            Model(id='video-hidden', name='doubao-seedance-c', category='video', provider_id='disabled-video'),
        ])

    app = create_mcp_app()
    async with app.router.lifespan_context(app), mcp_connection(app) as client:
        assert 'canvas_list_models' in {tool.name for tool in (await client.list_tools()).tools}
        filters = {'category': 'video', 'purpose': 'first_frame', 'q': 'seedance', 'page_size': 1}
        first = await invoke(client, 'canvas_list_models', **filters)
        assert first['items'] == [{'id': 'video-a', 'name': 'doubao-seedance-a'}]
        second = await invoke(client, 'canvas_list_models', **filters, cursor=first['next_cursor'])
        assert second == {'items': [{'id': 'video-b', 'name': 'doubao-seedance-b'}], 'next_cursor': None}
        empty = await invoke(client, 'canvas_list_models', category='video', q='missing-video')
        assert empty == {'items': [], 'next_cursor': None}


@pytest_asyncio.fixture
async def generated_mcp_video(runtime, image_storage, monkeypatch, tmp_path, request):
    """Create a video through the same generation tools used by an external client."""
    monkeypatch.setattr(dependencies, 'async_session_maker', runtime.sessions)

    async def copy_file_to(*, key, target):
        target.write(image_storage[key][0])

    monkeypatch.setattr(storage.storage_backend, 'copy_file_to', copy_file_to)
    async with runtime.sessions.begin() as db:
        db.add(Provider(tenant_id='default', id='journey-video', provider_key='volcengine', name='video',
                        base_url='https://video.test/v1', api_key='video-secret'))
        await db.flush()
        db.add_all([
            Model(id='journey-image', name='image-model', category='image', provider_id=runtime.provider_id),
            Model(id='journey-video', name='doubao-seedance', category='video', provider_id='journey-video'),
        ])

    mp4 = tmp_path / 'supplier.mp4'
    subprocess.run(
        ['ffmpeg', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=blue:s=32x24:d=1',
         '-c:v', 'libx264', str(mp4)],
        check=True,
    )
    mp4_bytes = mp4.read_bytes()
    text = 'A red boat on a quiet lake'
    reference_image = base64.b64encode(getattr(request, 'param', result_png(b'boat-image'))).decode()
    requests = []

    def supplier(request):
        if request.url.path.endswith('/chat/completions'):
            chunk = {'choices': [{'index': 0, 'delta': {'content': text}, 'finish_reason': 'stop'}]}
            message = f'data: {json.dumps(chunk)}\n\ndata: [DONE]\n\n'
            return httpx.Response(200, text=message, headers={'Content-Type': 'text/event-stream'})
        if request.url.host == 'frozen.test':
            requests.append(json.loads(request.content))
            return httpx.Response(200, json={'data': [{'b64_json': reference_image}]})
        if request.url.host == 'video.test':
            if request.method == 'POST':
                requests.append(json.loads(request.content))
                return httpx.Response(200, json={'id': 'boat-video'})
            return httpx.Response(200, json={'status': 'succeeded', 'content': {'video_url': 'https://media.test/boat.mp4'}})
        assert request.url.host == 'media.test'
        return httpx.Response(200, content=mp4_bytes, headers={'Content-Type': 'video/mp4'})

    app = create_mcp_app()
    async with app.router.lifespan_context(app), httpx.AsyncClient(transport=httpx.MockTransport(supplier)) as provider:
        worker = TaskWorker(runtime.sessions, client=provider)
        try:
            async with mcp_connection(app) as client:
                canvas = await invoke(client, 'canvas_create_free', command={'name': 'A boat on the lake'})
                ref, document = canvas['canvas_ref'], canvas['document']
                revision = canvas['revision']

                async def pick_model(category, **parameters):
                    available = await invoke(client, 'canvas_list_models', category=category, **parameters)
                    model_id = available['items'][0]['id']
                    capability = await invoke(client, 'canvas_model_capability', canvas_ref=ref, model_id=model_id)
                    assert capability['modality'] == category
                    return model_id

                async def save(name):
                    nonlocal revision
                    receipt = await invoke(client, 'canvas_save', canvas_ref=ref, command={
                        'request_id': name, 'expected_revision': revision, 'document': bind_document_prompts(document),
                    })
                    revision = receipt['revision']

                async def run(card_id):
                    precheck = await invoke(client, 'canvas_precheck', canvas_ref=ref, command={'card_id': card_id})
                    assert precheck['can_run'], precheck['diagnostics']
                    receipt = await invoke(client, 'canvas_submit_run', canvas_ref=ref, command={
                        'request_id': 'run-' + card_id, 'preview_token': precheck['preview_token'],
                    })
                    for _ in range(15):
                        await worker.tick()
                        await asyncio.gather(*worker.jobs.values())
                        result = await invoke(client, 'canvas_read_task_run', canvas_ref=ref, task_id=receipt['task_ids'][0])
                        node = result['result']['nodes'][0]
                        if node['status'] == 'succeeded':
                            outputs = await invoke(client, 'canvas_card_outputs', canvas_ref=ref, card_id=card_id)
                            return precheck, outputs['outputs'][0]
                        assert node['status'] not in ('failed', 'cancelled'), node
                        await asyncio.sleep(.25)
                    pytest.fail(f'{card_id} did not complete')

                def reference(source, port):
                    return {'id': 'ref-' + source, 'kind': 'reference', 'source': {
                        'canvas_id': ref['canvas_id'], 'card_id': source, 'port_id': port, 'position': 0,
                    }}

                def connect(source, source_port, target, target_port):
                    edge_id = source + '-' + target
                    document['edges'].append({'id': edge_id, 'source_card': source, 'source_port': source_port,
                                              'target_card': target, 'target_port': target_port})
                    document['input_order'][target] = {target_port: [edge_id]}

                document['cards'].append({'id': 'text', 'type': 'model.text', 'model_id': await pick_model('text'),
                                          'prompt': {'segments': [{'id': 'body', 'kind': 'text', 'text': 'Describe a boat.'}]}})
                await save('text-card')
                _, text_output = await run('text')
                assert text_output['text'] == text

                document['cards'].append({
                    'id': 'image', 'type': 'model.image', 'model_id': await pick_model('image', purpose='text_to_image'),
                    'config': {'count': 1, 'target_ratio': '1:1', 'resolution_profile': 'standard'},
                    'prompt': {'segments': [reference('text', 'text')]},
                })
                connect('text', 'text', 'image', 'text')
                await save('image-card')
                image_preview, image = await run('image')
                assert requests[0]['prompt'] == image_preview['input']['text'] == text

                video = {'id': 'video', 'type': 'model.video', 'model_id': await pick_model('video', purpose='first_frame'),
                         'config': {'ratio': '23:1', 'seconds': 5},
                         'prompt': {'segments': [{'id': 'frame', 'kind': 'instruction', 'command': '首帧参考',
                                                  'parameters': {}, 'references': [reference('image', 'image')]}]}}
                document['cards'].append(video)
                connect('image', 'image', 'video', 'first_frame')
                document['cards'].append({'id': 'check', 'type': 'review.check', 'check_model_id': runtime.model_id,
                                          'acceptance_requirements': [{'id': 'boat', 'content': '保持红船可见'}]})
                connect('video', 'check_basis', 'check', 'check_basis')
                await save('video-card-with-undeclared-ratio')
                warned = await invoke(client, 'canvas_precheck', canvas_ref=ref, command={'card_id': 'video'})
                assert warned['can_run']
                assert any(item['code'] == 'VIDEO_PARAMETER_DECLARATION_MISMATCH' and item['severity'] == 'warning'
                           and not item['blocks'] and item['target']['path'] == ['config', 'ratio']
                           for item in warned['diagnostics'])
                video['config']['ratio'] = '16:9'
                await save('corrected-video-card')
                video_preview, video_output = await run('video')
                assert requests[1]['ratio'] == video_preview['model']['params']['ratio'] == '16:9'
                assert video_preview['input']['video_media']['frames']['first']['file_id'] == image['file_id']
                assert requests[1]['content'] == [
                    {'type': 'image_url', 'role': 'first_frame', 'image_url': {'url': 'data:image/png;base64,' + reference_image}},
                ]
                saved = await invoke(client, 'canvas_read', canvas_ref=ref)
                assert saved['revision'] == revision
                assert [card['id'] for card in saved['document']['cards']] == ['text', 'image', 'video', 'check']
                reports = await runtime.client.get(f"/canvases/{ref['canvas_id']}/checks/check/reports")
                assert reports.raise_for_status().json()['data'] == []
            yield app, ref, video_output['file_id'], mp4_bytes
        finally:
            worker.text_pool.shutdown(wait=False)


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['independent'], indirect=True)
async def test_mcp_generates_video_with_selected_text_and_image_outputs(generated_mcp_video):
    app, reference, file_id, _ = generated_mcp_video
    async with mcp_connection(app) as client:
        result = await invoke(client, 'canvas_card_outputs', canvas_ref=reference, card_id='video')
        assert file_id
        assert result['outputs'][0]['payload'] == {'kind': 'video', 'file_id': file_id}
