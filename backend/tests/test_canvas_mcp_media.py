"""Select and reuse free canvas media through the public MCP and preview routes."""
import asyncio
import base64
from hashlib import sha256
import json

import httpx
import pytest
from tests.test_generation_canvas_images import result_png

from app.task_worker import TaskWorker
from tests.canvas_prompt_fixtures import bind_document_prompts
from tests.test_canvas_mcp import AUTHORIZATION
from tests.test_canvas_mcp_generation_runs import invoke, mcp_connection
from tests.test_canvas_mcp_model_discovery import generated_mcp_video, image_storage, runtime  # noqa: F401


async def video_result_identity(mcp, source):
    snapshot = await invoke(mcp, 'canvas_runtime_snapshot', canvas_ref=source)
    for run in snapshot['runs']:
        for node in run['nodes']:
            if node['card_id'] == 'video':
                return {'run_id': run['id'], 'node_id': node['id'], 'position': 0}
    raise AssertionError('No completed video run')


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['independent'], indirect=True)
async def test_mcp_reuses_generated_first_frame_across_free_canvases(runtime, generated_mcp_video):
    app, source, video_id, clip = generated_mcp_video
    transport = httpx.ASGITransport(app=app, root_path='/jellyfish')
    async with mcp_connection(app, transport=transport) as mcp, httpx.AsyncClient(
        transport=transport, base_url='http://test', headers=AUTHORIZATION,
    ) as http:
        uploaded = {}
        for kind, filename in [('image', 'source.png'), ('video', 'source.mp4'), ('audio', 'source.wav')]:
            data = kind.encode()
            prepared = (await invoke(mcp, 'canvas_prepare_upload', canvas_ref=source, upload={
                'request_id': kind, 'filename': filename, 'media_type': kind,
                'size_bytes': len(data), 'sha256': sha256(data).hexdigest(),
            }))['result']
            local = await http.post(prepared['upload_path'], headers=prepared['headers'],
                                    files={prepared['file_field']: (filename, data)})
            assert local.is_success, local.text
            listing = await invoke(mcp, 'canvas_list_media', media_type=kind)
            match = next(item for item in listing['items'] if item['file_id'] == local.json()['file_id'])
            uploaded[kind] = match['file_id']
            assert match['media_type'] == kind
            assert match['preview_path'].startswith('/jellyfish/')
            preview = await http.get(match['preview_path'], headers={'Range': 'bytes=0-1'})
            assert preview.status_code == 206 and preview.content == data[:2]

        private_upload = await http.post('/api/v1/studio/files/upload',
            data={'project_id': runtime.project_id, 'usage_kind': 'canvas_upload'},
            files={'file': ('private.png', b'private', 'image/png')})
        assert private_upload.is_success, private_upload.text
        private_id = private_upload.json()['data']['id']
        # 用户可在自由画布引用自己能读取的项目原件，MCP 仍不能沿用此授权。
        canvases = '/api/v1/studio/generation-canvases'
        created = await http.post(canvases, json={'name': '项目素材引用'})
        assert created.is_success, created.text
        canvas = created.json()['data']
        canvas['document']['cards'].append({'id': 'source', 'type': 'content.image', 'file_id': private_id})
        saved = await http.put(f"{canvases}/{canvas['id']}", json={
            'request_id': 'private-user', 'expected_revision': canvas['revision'], 'document': canvas['document'],
        })
        assert saved.is_success, saved.text
        denied = await mcp.call_tool('canvas_read', {'canvas_ref': {'canvas_id': canvas['id']}})
        assert denied.isError and 'INVALID_MEDIA_FILE' in denied.content[0].text
        frame = await invoke(mcp, 'canvas_prepare_video_frame', canvas_ref=source, command={
            'request_id': 'processed-frame', 'source_card_id': 'video', 'source_file_id': video_id,
            'at_ms': 0, 'result': (await video_result_identity(mcp, source)),
        })
        processed = await invoke(mcp, 'canvas_list_media', media_type='image')
        assert frame['file_id'] in {item['file_id'] for item in processed['items']}
        source_image = (await invoke(mcp, 'canvas_card_outputs', canvas_ref=source, card_id='image'))['outputs'][0]
        # The old image remains eligible after the source canvas removes its image card.
        document = (await invoke(mcp, 'canvas_read', canvas_ref=source))['document']
        document.update(cards=[], edges=[], input_order={})
        current = await invoke(mcp, 'canvas_read', canvas_ref=source)
        await invoke(mcp, 'canvas_save', canvas_ref=source, command={
            'request_id': 'remove-source-cards', 'expected_revision': current['revision'], 'document': document,
        })
        listing = await invoke(mcp, 'canvas_list_media', media_type='image')
        assert all(item['media_type'] == 'image' and item['file_id'] != private_id for item in listing['items'])
        image = next(item for item in listing['items'] if item['file_id'] == source_image['file_id'])
        assert image['source_canvas_ref'] == source
        page = await invoke(mcp, 'canvas_list_media', media_type='image', page_size=1)
        assert page['pagination']['total'] == len(listing['items']) and len(page['items']) == 1
        next_page = await invoke(mcp, 'canvas_list_media', media_type='image', page_size=1, page=2)
        assert next_page['items'][0]['file_id'] != page['items'][0]['file_id']
        download = await http.get(image['preview_path'])
        assert download.content == result_png(b'boat-image')
        assert (await http.get(image['preview_path'].replace(image['file_id'], private_id))).status_code == 404
        async with httpx.AsyncClient(transport=transport, base_url='http://test') as anonymous:
            assert (await anonymous.get(image['preview_path'])).status_code == 401

        target = await invoke(mcp, 'canvas_create_free', command={'name': '复用首帧'})
        ref = target['canvas_ref']
        media_ref = {'id': 'first', 'kind': 'reference', 'source': {
            'canvas_id': ref['canvas_id'], 'card_id': 'reference', 'port_id': 'image', 'position': 0,
        }}
        model = (await invoke(mcp, 'canvas_list_models', category='video', purpose='first_frame'))['items'][0]['id']
        target['document'].update(cards=[
            {'id': 'reference', 'type': 'content.image', 'file_id': image['file_id']},
            {'id': 'video', 'type': 'model.video', 'model_id': model,
             'config': {'ratio': '16:9', 'seconds': 5}, 'prompt': {'segments': [
                {'id': 'frame', 'kind': 'instruction', 'command': '首帧参考', 'parameters': {}, 'references': [media_ref]},
             ]}},
            {'id': 'video-content', 'type': 'content.video', 'file_id': uploaded['video']},
            {'id': 'audio-content', 'type': 'content.audio', 'file_id': uploaded['audio']},
        ], edges=[{'id': 'edge', 'source_card': 'reference', 'source_port': 'image',
                   'target_card': 'video', 'target_port': 'first_frame'}],
           input_order={'video': {'first_frame': ['edge']}})
        bind_document_prompts(target['document'])
        target['document']['cards'][0]['file_id'] = private_id
        private = await mcp.call_tool('canvas_save', {'canvas_ref': ref, 'command': {
            'request_id': 'private-origin', 'expected_revision': 0, 'document': target['document'],
        }})
        assert private.isError and 'INVALID_MEDIA_FILE' in private.content[0].text
        target['document']['cards'][0]['file_id'] = image['file_id']
        await invoke(mcp, 'canvas_save', canvas_ref=ref, command={
            'request_id': 'bind-across-canvases', 'expected_revision': 0, 'document': target['document'],
        })
        reopened = await invoke(mcp, 'canvas_read', canvas_ref=ref)
        cards = {card['id']: card for card in reopened['document']['cards']}
        assert cards['reference']['file_id'] == image['file_id']
        assert cards['video-content']['file_id'] == uploaded['video']
        assert cards['audio-content']['file_id'] == uploaded['audio']
        check = await invoke(mcp, 'canvas_precheck', canvas_ref=ref, command={'card_id': 'video'})
        assert check['can_run'], check['diagnostics']
        assert check['input']['video_media']['frames']['first']['file_id'] == image['file_id']
        receipt = await invoke(mcp, 'canvas_submit_run', canvas_ref=ref, command={
            'request_id': 'render-across-canvases', 'preview_token': check['preview_token'],
        })

        requests = []

        def supplier(request):
            if request.method == 'POST':
                requests.append(json.loads(request.content))
                return httpx.Response(200, json={'id': 'second-boat-video'})
            if request.url.host == 'video.test':
                return httpx.Response(200, json={'status': 'succeeded', 'content': {'video_url': 'https://media.test/clip.mp4'}})
            return httpx.Response(200, content=clip, headers={'Content-Type': 'video/mp4'})

        async with httpx.AsyncClient(transport=httpx.MockTransport(supplier)) as provider:
            worker = TaskWorker(runtime.sessions, client=provider)
            try:
                for _ in range(15):
                    await worker.tick()
                    await asyncio.gather(*worker.jobs.values())
                    run = await invoke(mcp, 'canvas_read_task_run', canvas_ref=ref, task_id=receipt['task_ids'][0])
                    status = run['result']['nodes'][0]['status']
                    assert status not in ('failed', 'cancelled')
                    if status == 'succeeded':
                        break
                    await asyncio.sleep(.25)
                else:
                    pytest.fail('second canvas video did not complete')
            finally:
                worker.text_pool.shutdown(wait=False)
        encoded = base64.b64encode(result_png(b'boat-image')).decode()
        assert requests[0]['content'] == [
            {'type': 'image_url', 'role': 'first_frame', 'image_url': {'url': 'data:image/png;base64,' + encoded}},
        ]

        # 原图在下一次受理后成为项目私有。领取执行不能沿用受理时判断。
        again = await invoke(mcp, 'canvas_precheck', canvas_ref=ref, command={'card_id': 'video'})
        queued = await invoke(mcp, 'canvas_submit_run', canvas_ref=ref, command={
            'request_id': 'render-before-removal', 'preview_token': again['preview_token'],
        })
        entities = '/api/v1/studio/entities/prop'
        created = await http.post(entities, json={'id': 'role', 'project_id': runtime.project_id, 'name': '道具'})
        assert created.status_code == 201, created.text
        added = await http.post(entities + '/role/images', json={'file_id': image['file_id'], 'view_angle': 'FRONT'})
        assert added.status_code == 201, added.text
        assert (await mcp.call_tool('canvas_read', {'canvas_ref': ref})).isError
        assert (await http.get(image['preview_path'])).status_code == 404
        requests.clear()
        async with httpx.AsyncClient(transport=httpx.MockTransport(supplier)) as provider:
            worker = TaskWorker(runtime.sessions, client=provider)
            try:
                await worker.tick()
                await asyncio.gather(*worker.jobs.values())
            finally:
                worker.text_pool.shutdown(wait=False)
        assert not requests
        current = await runtime.client.get(f"/api/v1/film/tasks/{queued['task_ids'][0]}/result")
        assert current.json()['data']['status'] == 'failed'
