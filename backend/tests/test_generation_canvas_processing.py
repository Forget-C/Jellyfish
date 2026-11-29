"""媒体处理的候选身份通过公开画布接口保存和编译。"""
import pytest

from tests.test_generation_canvas_runs import runtime  # noqa: F401
from tests.test_generation_canvas_images import image_storage  # noqa: F401
from tests.canvas_urls import canvas_url, seed_scene_canvas
from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # noqa: F401


@pytest.mark.asyncio
async def test_last_frame_can_be_adopted_before_video_is_connected(canvas_client):
    client = canvas_client
    canvas = (await seed_scene_canvas(client, '/canvases/p', json={})).json()['data']
    url = canvas_url(f"/canvases/p/{canvas['id']}")
    source = {'canvas_id': canvas['id'], 'card_id': 'tail', 'port_id': 'image', 'position': 0}
    binding = {'id': 'first', 'source': source, 'input_port': 'first_frame'}
    document = canvas['document']
    document.update(cards=[{'id': 'tail', 'type': 'processor.last_frame'},
        {'id': 'next', 'type': 'model.video', 'input_bindings': [binding]}],
        edges=[{'id': 'use', 'source_card': 'tail', 'source_port': 'image', 'target_card': 'next', 'target_port': 'first_frame'}],
        input_order={'next': {'first_frame': ['use']}})
    saved = await client.put(url, json={'request_id': 'save', 'expected_revision': 0, 'document': document})
    assert saved.status_code == 200, saved.text
    candidate, = (await client.get(url + '/cards/next/outputs')).json()['data']['candidates']
    assert candidate['source'] == source and not candidate['available']
    reopened = (await client.get(url)).json()['data']['document']
    assert reopened['cards'][1]['input_bindings'][0]['source'] == source
    assert reopened['cards'][1]['input_bindings'][0]['input_port'] == 'first_frame'
    compiled = (await client.get(url + '/cards/next/compile')).json()['data']
    assert any(d['code'] == 'OUTPUT_MISSING' and d['target'].get('source_card_id') == 'tail'
               for d in compiled['diagnostics'])


@pytest.mark.asyncio
@pytest.mark.parametrize('variable_rate', [False, True])
async def test_saved_source_supplies_real_last_frame_to_provider(runtime, image_storage, tmp_path, variable_rate):
    import asyncio
    import base64
    import json
    import subprocess

    import httpx
    from app.api.v1.routes.studio.files import router
    from app.models.llm import Model, Provider
    from app.task_worker import TaskWorker
    runtime.app.include_router(router, prefix='/files')
    clip = tmp_path / 'clip.mp4'
    # Three different frames; optional PTS gaps and a longer audio stream.
    subprocess.run(['ffmpeg', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=red:s=16x16:r=10:d=0.2',
        '-f', 'lavfi', '-i', 'color=blue:s=16x16:r=10:d=0.1', '-f', 'lavfi', '-i', 'anullsrc=d=1',
        '-filter_complex', 'concat=n=2:v=1:a=0' + (',setpts=if(eq(N\\,2)\\,4\\,N)/10/TB' if variable_rate else ''),
        '-map', '2:a', '-fps_mode', 'vfr', '-c:v', 'libx264', str(clip)], check=True)
    uploaded = await runtime.client.post('/files/upload', files={'file': ('clip.mp4', clip.read_bytes(), 'video/mp4')},
        data={'project_id': runtime.project_id, 'usage_kind': 'canvas_upload', 'source_ref': runtime.canvas_id})
    assert uploaded.status_code == 201, uploaded.text
    async with runtime.sessions.begin() as db:
        model = await db.get(Model, runtime.model_id)
        model.category, model.name, model.params = 'video', 'doubao-seedance', {}
        (await db.get(Provider, runtime.provider_id)).provider_key = 'volcengine'
    source = {'canvas_id': runtime.canvas_id, 'card_id': 'tail', 'port_id': 'image', 'position': 0}
    video = {'id': 'v', 'type': 'model.video', 'model_id': runtime.model_id, 'config': {'ratio': '16:9', 'seconds': 5},
        'prompt': {'segments': [{'id': 'p', 'kind': 'text', 'text': 'Continue.'}]}}
    doc = runtime.document
    doc.update(cards=[video, {'id': 'tail', 'type': 'processor.last_frame'},
        {'id': 'clip', 'type': 'content.video', 'file_id': uploaded.json()['data']['id']},
        {'id': 'other', 'type': 'model.image', 'input_bindings': [{'id': 'also', 'source': source, 'input_port': 'image'}]}],
        edges=[{'id': 'use', 'source_card': 'tail', 'source_port': 'image', 'target_card': 'v', 'target_port': 'first_frame'},
               {'id': 'other-use', 'source_card': 'tail', 'source_port': 'image', 'target_card': 'other', 'target_port': 'image'}],
        input_order={'v': {'first_frame': ['use']}, 'other': {'image': ['other-use']}})
    async def save(revision):
        res = await runtime.client.put(runtime.url, json={'expected_revision': revision, 'request_id': str(revision), 'document': doc})
        assert res.status_code == 200, res.text
    async def precheck():
        return (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'v'})).json()['data']
    await save(1)
    candidate_only = await precheck()
    assert candidate_only['can_run'], candidate_only['diagnostics']
    video['input_bindings'] = [{'id': 'first', 'source': source, 'input_port': 'first_frame'}]
    doc['edges'].append({'id': 'from', 'source_card': 'clip', 'source_port': 'video', 'target_card': 'tail', 'target_port': 'video'})
    doc['input_order']['tail'] = {'video': ['from']}
    await save(2)
    blocked = await precheck()
    assert not blocked['can_run']
    requests = []
    def provider(request):
        requests.append(json.loads(request.content))
        return httpx.Response(200, json={'id': 'remote-video'})
    async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as client:
        worker = TaskWorker(runtime.sessions, client=client)
        try:
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
            assert not requests
            preview = await precheck()
            assert preview['can_run'], preview
            first = preview['input']['video_media']['frames']['first']
            other, = (await runtime.client.get(runtime.url + '/cards/other/outputs')).json()['data']['candidates']
            assert other['source'] == source and other['file_id'] == first['file_id']
            accepted = await runtime.client.post(runtime.url + '/runs', json={'request_id': 'run', 'preview_token': preview['preview_token']})
            assert accepted.status_code == 200, accepted.text
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
        finally:
            worker.text_pool.shutdown(wait=False)
    first_image, = [item for item in requests[0]['content'] if item.get('role') == 'first_frame']
    png = base64.b64decode(first_image['image_url']['url'].split(',')[1])
    rgb = subprocess.run(['ffmpeg', '-loglevel', 'error', '-i', 'pipe:0', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'],
                          input=png, capture_output=True, check=True).stdout
    assert rgb[2] > 220 and rgb[0] < 30


@pytest.mark.asyncio
async def test_last_frame_rejects_two_simultaneous_sources(canvas_client):
    canvas = (await seed_scene_canvas(canvas_client, '/canvases/p', json={})).json()['data']
    document = canvas['document']
    document.update(cards=[{'id': 'tail', 'type': 'processor.last_frame'},
        {'id': 'first', 'type': 'content.video'}, {'id': 'second', 'type': 'content.video'}],
        edges=[{'id': source, 'source_card': source, 'source_port': 'video', 'target_card': 'tail', 'target_port': 'video'}
               for source in ('first', 'second')], input_order={'tail': {'video': ['first', 'second']}})
    url = canvas_url(f"/canvases/p/{canvas['id']}")
    res = await canvas_client.put(url, json={'expected_revision': 0, 'request_id': 'two', 'document': document})
    assert res.status_code == 422, res.text
    assert res.json()['detail']['target']['card_id'] == 'tail'
