"""媒体处理的候选身份通过公开画布接口保存和编译。"""
import pytest
from tests.test_generation_canvas_images import result_png
import base64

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
@pytest.mark.parametrize(('operation', 'channel'), [('processor.last_frame', 2), ('processor.first_frame', 0)])
async def test_saved_source_supplies_real_boundary_frame_to_provider(runtime, image_storage, tmp_path, variable_rate, operation, channel):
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
        db.add(Provider(tenant_id='default', id='image-provider', provider_key='openai', name='Image', api_key='secret', base_url='https://images.test/v1'))
        await db.flush()
        db.add(Model(id='image-model', category='image', name='image-model', provider_id='image-provider',
                     capability_profile={'image_modes': {'edit': {'supported': True}}}))
    source = {'canvas_id': runtime.canvas_id, 'card_id': 'frame', 'port_id': 'image', 'position': 0}
    video = {'id': 'v', 'type': 'model.video', 'model_id': runtime.model_id, 'config': {'ratio': '16:9', 'seconds': 5},
        'prompt': {'segments': [{'id': 'p', 'kind': 'text', 'text': 'Continue.'}]}}
    doc = runtime.document
    doc.update(cards=[video, {'id': 'frame', 'type': operation},
        {'id': 'clip', 'type': 'content.video', 'file_id': uploaded.json()['data']['id']},
        {'id': 'other', 'type': 'model.image', 'model_id': 'image-model', 'prompt': {'segments': [{'id': 'p', 'kind': 'text', 'text': 'Continue.'}]},
         'config': {'count': 1, 'target_ratio': '1:1', 'resolution_profile': 'standard'}, 'input_bindings': [{'id': 'also', 'source': source, 'input_port': 'image'}]}],
        edges=[{'id': 'use', 'source_card': 'frame', 'source_port': 'image', 'target_card': 'v', 'target_port': 'first_frame'},
               {'id': 'other-use', 'source_card': 'frame', 'source_port': 'image', 'target_card': 'other', 'target_port': 'image'}],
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
    doc['edges'].append({'id': 'from', 'source_card': 'clip', 'source_port': 'video', 'target_card': 'frame', 'target_port': 'video'})
    doc['input_order']['frame'] = {'video': ['from']}
    await save(2)
    blocked = await precheck()
    assert not blocked['can_run']
    requests = []
    def provider(request):
        requests.append(json.loads(request.content))
        if request.url.host == 'images.test':
            return httpx.Response(200, json={'data': [{'b64_json': base64.b64encode(result_png(b'x')).decode()}]})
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
            img_preview = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'other'})).json()['data']
            assert img_preview['can_run'], img_preview
            img_accepted = await runtime.client.post(runtime.url + '/runs', json={'request_id': 'run-image', 'preview_token': img_preview['preview_token']})
            assert img_accepted.status_code == 200, img_accepted.text
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
        finally:
            worker.text_pool.shutdown(wait=False)
    video_request, = [request for request in requests if 'content' in request]
    image_request, = [request for request in requests if 'images' in request]
    first_image, = [item for item in video_request['content'] if item.get('role') == 'first_frame']
    png = base64.b64decode(first_image['image_url']['url'].split(',')[1])
    assert [base64.b64decode(item['image_url'].split(',')[1]) for item in image_request['images']] == [png]
    rgb = subprocess.run(['ffmpeg', '-loglevel', 'error', '-i', 'pipe:0', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'],
                          input=png, capture_output=True, check=True).stdout
    assert rgb[channel] > 220 and rgb[2 - channel] < 30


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


@pytest.mark.asyncio
@pytest.mark.parametrize('manual', [False, True])
async def test_published_video_updates_frame_without_changing_accepted_next_shot(runtime, image_storage, tmp_path, monkeypatch, manual):
    import asyncio
    from datetime import timedelta
    import subprocess
    import httpx
    from app.api.v1.routes.studio.files import router
    from app.models.llm import Model, Provider
    from app.services.task_service import utcnow
    from app.task_worker import TaskWorker

    runtime.app.include_router(router, prefix='/files')
    clips = {}
    for color in ['red', 'blue']:
        path = tmp_path / (color + '.mp4')
        subprocess.run(['ffmpeg', '-loglevel', 'error', '-f', 'lavfi', '-i', f'color={color}:s=16x16:d=0.1',
                        '-c:v', 'libx264', str(path)], check=True)
        clips[color] = path.read_bytes()
    async with runtime.sessions.begin() as db:
        model = await db.get(Model, runtime.model_id)
        model.category, model.name, model.params = 'video', 'doubao-seedance', {}
        (await db.get(Provider, runtime.provider_id)).provider_key = 'volcengine'
    doc = runtime.document
    src = {'canvas_id': runtime.canvas_id, 'card_id': 'tail', 'port_id': 'image', 'position': 0}
    def model_card(card_id):
        return {'id': card_id, 'type': 'model.video', 'model_id': runtime.model_id, 'config': {'ratio': '16:9', 'seconds': 5},
                'prompt': {'segments': [{'id': 'p', 'kind': 'text', 'text': card_id}]}}
    doc.update(cards=[model_card('a'), model_card('b'), {'id': 'tail', 'type': 'processor.pick_frame' if manual else 'processor.last_frame'}],
        edges=[{'id': 'clip', 'source_card': 'a', 'source_port': 'video', 'target_card': 'tail', 'target_port': 'video'},
               {'id': 'first', 'source_card': 'tail', 'source_port': 'image', 'target_card': 'b', 'target_port': 'first_frame'}],
        input_order={'tail': {'video': ['clip']}, 'b': {'first_frame': ['first']}})
    doc['cards'][1]['input_bindings'] = [{'id': 'f', 'source': src, 'input_port': 'first_frame'}]
    res = await runtime.client.put(runtime.url, json={'expected_revision': 1, 'request_id': 'save-chain', 'document': doc})
    assert res.status_code == 200, res.text

    async def precheck(card_id):
        return (await runtime.client.post(runtime.url + '/precheck', json={'card_id': card_id})).json()['data']

    async def accept(card_id, request):
        preview = await precheck(card_id)
        assert preview['can_run'], preview
        command = {'request_id': request, 'preview_token': preview['preview_token']}
        result = await runtime.client.post(runtime.url + '/runs', json=command)
        assert result.status_code == 200, result.text
        return result.json()['data']

    async def picked():
        response = await runtime.client.get(runtime.url + '/cards/tail/outputs')
        return response.json()['data']['outputs'][0]

    async def confirm(view, request_id):
        state = view['frame_selection']
        return await runtime.client.post(runtime.url + '/cards/tail/frames/confirm', json={
            'request_id': request_id, 'source_version': state['source_version'],
            'expected_selection_id': state['selection_id'], 'at_ms': 0})

    color = 'red'
    def provider(request):
        if request.method == 'POST':
            return httpx.Response(200, json={'id': color})
        if request.url.path.endswith('/fail'):
            return httpx.Response(200, json={'status': 'failed', 'error': {'message': 'failed video'}})
        if request.url.host == 'media.test':
            return httpx.Response(200, content=clips[request.url.path[1:]], headers={'Content-Type': 'video/mp4'})
        return httpx.Response(200, json={'status': 'succeeded', 'content': {'video_url': 'https://media.test/' + request.url.path.split('/')[-1]}})
    clock = [utcnow()]
    monkeypatch.setattr('app.task_worker.utcnow', lambda: clock[0])
    monkeypatch.setattr('app.services.task_service.utcnow', lambda: clock[0])
    async def assert_pending(message):
        preview = await precheck('b')
        assert not preview['can_run'] and preview['preview_token'] is None
        compiled = preview['input']
        assert compiled['text'] == 'b'
        assert not compiled['media'] and not compiled['mapping'] and not compiled['used']
        assert any(d['code'] == 'OUTPUT_MISSING' and d['message'] == message
                   and d['target'].get('source_card_id') == 'tail' for d in preview['diagnostics'])

    await assert_pending('等待源视频')
    async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as client:
        worker = TaskWorker(runtime.sessions, client=client)
        async def tick():
            clock[0] += timedelta(seconds=10)
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
            await asyncio.sleep(0)
        try:
            await accept('a', 'red-video')
            await tick()
            await tick()
            await tick()
            if manual:
                old_view = await picked()
                assert old_view['processing_status'] == 'awaiting_selection'
                await assert_pending('等待选帧')
                confirmed = await confirm(old_view, 'pick-red')
                assert confirmed.status_code == 200, confirmed.text
                assert confirmed.json()['data']['frame_selection']['at_ms'] == 0
                assert (await confirm(old_view, 'pick-red')).json()['data'] == confirmed.json()['data']
            red = (await precheck('b'))['input']['video_media']['frames']['first']['file_id']
            doc['edges'][0]['result_scope'] = {'mode': 'only', 'positions': [0]}
            selected = await runtime.client.put(runtime.url, json={'request_id': 'result-0', 'expected_revision': 2, 'document': doc})
            assert selected.status_code == 200, selected.text
            color = 'fail'
            await accept('a', 'failed-rerun')
            await tick()
            await tick()
            assert (await precheck('b'))['input']['video_media']['frames']['first']['file_id'] == red
            accepted = await accept('b', 'frozen')
            color = 'blue'
            unpublished = await accept('a', 'blue-video')
            next(card for card in doc['cards'] if card['id'] == 'a')['config']['seconds'] = None
            edited = await runtime.client.put(runtime.url, json={'request_id': 'edit-during-video',
                'expected_revision': 3, 'document': doc})
            assert edited.status_code == 200, edited.text
            await tick()
            assert (await precheck('b'))['input']['video_media']['frames']['first']['file_id'] == red
            await tick()
            # 修改时长后的结果仅入历史，固定和自动取帧都保留原来源。
            state = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
            history = next(run for run in state['runs'] if run['id'] == unpublished['run_id'])['nodes'][0]
            assert history['status'] == 'succeeded' and not history['current_output_updated']
            assert (await precheck('b'))['input']['video_media']['frames']['first']['file_id'] == red
            next(card for card in doc['cards'] if card['id'] == 'a')['config']['seconds'] = 5
            restored = await runtime.client.put(runtime.url, json={'request_id': 'restore-duration',
                'expected_revision': 4, 'document': doc})
            assert restored.status_code == 200, restored.text
            await accept('a', 'publish-blue')
            await tick()
            await tick()
            if manual:
                view = await picked()
                assert view['frame_selection']['source_changed'] and view['file_id'] == red
                assert view['frame_selection']['source_version'] != old_view['frame_selection']['source_version']
                old_preview = await precheck('b')
                assert old_preview['can_run'] and old_preview['input']['video_media']['frames']['first']['file_id'] == red
                retained = await accept('b', 'retain-red-after-update')
                assert (await confirm(old_view, 'late-red-confirm')).status_code == 409
                changed = await confirm(view, 'pick-blue')
                assert changed.status_code == 200, changed.text
                assert not changed.json()['data']['frame_selection']['source_changed']
                assert (await confirm(view, 'late-blue-confirm')).status_code == 409
            else:
                assert not (await precheck('b'))['can_run']
            await tick()
            new = await precheck('b')
            assert new['can_run'] and new['input']['video_media']['frames']['first']['file_id'] != red
            state = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
            frozen = next(run for run in state['runs'] if run['id'] == accepted['run_id'])
            assert frozen['nodes'][0]['basis']['input']['video_media']['frames']['first']['file_id'] == red
            if manual:
                frozen_again = next(run for run in state['runs'] if run['id'] == retained['run_id'])
                assert frozen_again['nodes'][0]['basis']['input']['video_media']['frames']['first']['file_id'] == red
            assert len(state['runs']) == (6 if manual else 5)
            if manual:
                await tick()
                latest = await accept('b', 'confirmed-blue')
                state = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
                after = next(run for run in state['runs'] if run['id'] == latest['run_id'])
                assert after['nodes'][0]['basis']['input']['video_media']['frames']['first']['file_id'] == new['input']['video_media']['frames']['first']['file_id']
            for file_id, channel in [(red, 0), (new['input']['video_media']['frames']['first']['file_id'], 2)]:
                frame = await runtime.client.get('/files/' + file_id + '/download')
                assert frame.status_code == 200, frame.text
                pixel = subprocess.run(['ffmpeg', '-loglevel', 'error', '-i', 'pipe:0', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'],
                                       input=frame.content, capture_output=True, check=True).stdout
                assert pixel[channel] > 220 and pixel[2 - channel] < 30
        finally:
            worker.text_pool.shutdown(wait=False)


@pytest.mark.asyncio
async def test_retry_is_scoped_to_the_failed_attempt(runtime, image_storage):
    import asyncio
    from sqlalchemy import event
    from app.api.v1.routes.studio.files import router
    from app.models.studio import FileItem
    from app.task_worker import TaskWorker
    runtime.app.include_router(router, prefix='/files')
    uploaded = await runtime.client.post('/files/upload', files={'file': ('broken.mp4', b'broken fixture', 'video/mp4')},
        data={'project_id': runtime.project_id, 'usage_kind': 'canvas_upload', 'source_ref': runtime.canvas_id})
    doc = runtime.document
    doc.update(cards=[{'id': 'tail', 'type': 'processor.last_frame'},
                      {'id': 'clip', 'type': 'content.video', 'file_id': uploaded.json()['data']['id']}],
        edges=[{'id': 'in', 'source_card': 'clip', 'source_port': 'video', 'target_card': 'tail', 'target_port': 'video'}],
        input_order={'tail': {'video': ['in']}})
    saved = await runtime.client.put(runtime.url, json={'request_id': 'bad-video', 'expected_revision': 1, 'document': doc})
    assert saved.status_code == 200, saved.text
    worker = TaskWorker(runtime.sessions)
    try:
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        output, = (await runtime.client.get(runtime.url + '/cards/tail/outputs')).json()['data']['outputs']
        assert output['processing_status'] == 'failed' and output['processing_error']
        body = {'failed_task_id': output['processing_task_id']}
        url = runtime.url + '/cards/tail/processing/retry'
        first = await runtime.client.post(url, json=body)
        assert first.status_code == 200, first.text
        new = first.json()['data']
        assert new['processing_status'] == 'processing' and new['processing_task_id'] != body['failed_task_id']
        assert new['source'] == output['source']

        async def replay_file_queries():
            file_selects = []

            def count_files(_connection, _cursor, statement, _parameters, _context, _executemany):
                if statement.lstrip().upper().startswith('SELECT') and FileItem.__tablename__ in statement:
                    file_selects.append(statement)

            engine = runtime.sessions.kw['bind'].sync_engine
            event.listen(engine, 'before_cursor_execute', count_files)
            try:
                replay = await runtime.client.post(url, json=body)
            finally:
                event.remove(engine, 'before_cursor_execute', count_files)
            assert replay.status_code == 200, replay.text
            assert replay.json()['data'] == new
            return len(file_selects)

        baseline_file_queries = await replay_file_queries()
        adjacent = await runtime.client.post('/files/upload', files={'file': ('adjacent.mp4', b'adjacent fixture', 'video/mp4')},
            data={'project_id': runtime.project_id, 'usage_kind': 'canvas_upload', 'source_ref': runtime.canvas_id})
        assert adjacent.status_code == 201, adjacent.text
        doc['cards'].extend([{'id': 'pick', 'type': 'processor.pick_frame'},
                             {'id': 'adjacent', 'type': 'content.video', 'file_id': adjacent.json()['data']['id']}])
        doc['edges'].append({'id': 'pick-in', 'source_card': 'adjacent', 'source_port': 'video',
                             'target_card': 'pick', 'target_port': 'video'})
        doc['input_order']['pick'] = {'video': ['pick-in']}
        added = await runtime.client.put(runtime.url, json={'request_id': 'adjacent-picker', 'expected_revision': 2, 'document': doc})
        assert added.status_code == 200, added.text
        picker, = (await runtime.client.get(runtime.url + '/cards/pick/outputs')).json()['data']['outputs']
        assert picker['processing_status'] == 'awaiting_selection'
        assert await replay_file_queries() == baseline_file_queries

        doc.update(edges=[], input_order={})
        assert (await runtime.client.put(runtime.url, json={'request_id': 'unlink', 'expected_revision': 3, 'document': doc})).status_code == 200
        assert (await runtime.client.post(url, json=body)).status_code == 409
    finally:
        worker.text_pool.shutdown(wait=False)


@pytest.mark.asyncio
@pytest.mark.parametrize('operation', ['processor.last_frame', 'processor.first_frame'])
async def test_late_old_extraction_cannot_replace_new_source(runtime, image_storage, tmp_path, monkeypatch, operation):
    import asyncio
    import subprocess
    from app.api.v1.routes.studio.files import router
    from app.core import storage
    from app.task_worker import TaskWorker
    runtime.app.include_router(router, prefix='/files')
    cards = [{'id': 'tail', 'type': operation}]
    for color in ('red', 'blue'):
        video = tmp_path / (color + '.mp4')
        subprocess.run(['ffmpeg', '-loglevel', 'error', '-f', 'lavfi', '-i', f'color={color}:s=16x16:d=0.1',
                        '-c:v', 'libx264', str(video)], check=True)
        upload = await runtime.client.post('/files/upload', files={'file': (video.name, video.read_bytes(), 'video/mp4')},
            data={'project_id': runtime.project_id, 'usage_kind': 'canvas_upload', 'source_ref': runtime.canvas_id})
        cards.append({'id': color, 'type': 'content.video', 'file_id': upload.json()['data']['id']})
    doc = runtime.document
    doc.update(cards=cards, input_order={'tail': {'video': ['clip']}})
    async def save(color, revision):
        doc['edges'] = [{'id': 'clip', 'source_card': color, 'source_port': 'video', 'target_card': 'tail', 'target_port': 'video'}]
        response = await runtime.client.put(runtime.url, json={'request_id': color, 'expected_revision': revision, 'document': doc})
        assert response.status_code == 200, response.text

    red_started, release = asyncio.Event(), asyncio.Event()
    original_download = storage.download_file
    async def download(*, key):
        data = await original_download(key=key)
        if data == (tmp_path / 'red.mp4').read_bytes():
            red_started.set()
            await release.wait()
        return data
    monkeypatch.setattr(storage, 'download_file', download)
    async def current():
        return (await runtime.client.get(runtime.url + '/cards/tail/outputs')).json()['data']['outputs'][0]
    worker = TaskWorker(runtime.sessions)
    try:
        await save('red', 1)
        await worker.tick()
        await asyncio.wait_for(red_started.wait(), 5)
        old_jobs = set(worker.jobs.values())
        await save('blue', 2)
        await save('blue', 2)
        await worker.tick()
        await asyncio.gather(*(set(worker.jobs.values()) - old_jobs))
        blue = await current()
        assert blue['available']
        release.set()
        await asyncio.gather(*old_jobs)
        assert await current() == blue
        response = await runtime.client.get('/files/' + blue['file_id'] + '/download')
        assert response.status_code == 200, response.text
        rgb = subprocess.run(['ffmpeg', '-loglevel', 'error', '-i', 'pipe:0', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'],
                             input=response.content, capture_output=True, check=True).stdout
        assert rgb[2] > 220 and rgb[0] < 30
    finally:
        release.set()
        await asyncio.gather(*worker.jobs.values())
        worker.text_pool.shutdown(wait=False)


@pytest.mark.asyncio
@pytest.mark.parametrize('withdraw', [True, False])
async def test_deletion_waits_for_saved_media_processing(runtime, image_storage, tmp_path, monkeypatch, withdraw):
    import asyncio
    import subprocess
    from app.api.v1.routes.studio.files import router
    from app.core import storage
    from app.task_worker import TaskWorker
    from tests.canvas_urls import canvas_params
    runtime.app.include_router(router, prefix='/files')
    clip = tmp_path / 'video.mp4'
    subprocess.run(['ffmpeg', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=red:s=16x16:r=1:d=1',
                    '-c:v', 'libx264', str(clip)], check=True)
    uploaded = await runtime.client.post('/files/upload', files={'file': ('video.mp4', clip.read_bytes(), 'video/mp4')},
        data={'project_id': runtime.project_id, 'usage_kind': 'canvas_upload', 'source_ref': runtime.canvas_id})
    doc = runtime.document
    doc.update(cards=[{'id': 'clip', 'type': 'content.video', 'file_id': uploaded.json()['data']['id']},
                      {'id': 'frame', 'type': 'processor.first_frame'}],
               edges=[{'id': 'in', 'source_card': 'clip', 'source_port': 'video', 'target_card': 'frame', 'target_port': 'video'}],
               input_order={'frame': {'video': ['in']}})
    saved = await runtime.client.put(runtime.url, json={'request_id': 'process', 'expected_revision': 1, 'document': doc})
    assert saved.status_code == 200, saved.text
    async def delete_canvas():
        return await runtime.client.delete(runtime.url, params={**canvas_params(runtime.url), 'expected_revision': 2})
    async def assert_busy():
        for response in (await delete_canvas(), await runtime.client.delete('/projects/' + runtime.project_id)):
            assert response.status_code == 409 and response.json()['detail']['code'] == 'CANVAS_TASK_BUSY', response.text

    await assert_busy()
    started, release = asyncio.Event(), asyncio.Event()
    download = storage.download_file
    async def wait_for_download(*, key):
        started.set()
        await release.wait()
        return await download(key=key)
    monkeypatch.setattr(storage, 'download_file', wait_for_download)
    from tests.test_task_admission import Policy, ProjectAccess
    policy = Policy()
    worker = TaskWorker(runtime.sessions, policy=policy)
    try:
        await worker.tick()
        await asyncio.wait_for(started.wait(), 5)
        await assert_busy()
        if withdraw:
            policy.level = ProjectAccess.NONE
    finally:
        release.set()
        await asyncio.gather(*worker.jobs.values())
        worker.text_pool.shutdown(wait=False)
    frame, = (await runtime.client.get(runtime.url + '/cards/frame/outputs')).json()['data']['outputs']
    if withdraw:
        assert not frame['available']
        assert not any(key.endswith('.png') for key in image_storage)
        return
    assert frame['available']
    deleted = await delete_canvas()
    assert deleted.status_code == 200, deleted.text
    details = (await runtime.client.get('/files/' + frame['file_id'])).json()['data']
    retained, = details['usages']
    assert retained['project_id'] == runtime.project_id and retained['usage_kind'] == 'generated'
    assert not retained['source_ref']
    assert (await runtime.client.delete('/projects/' + runtime.project_id)).status_code in (200, 204)
