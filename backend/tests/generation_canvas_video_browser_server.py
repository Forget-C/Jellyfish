"""Actual canvas page/Worker fixture; only provider HTTP and object storage replaced."""
import asyncio
from hashlib import sha256
import json
import os
from pathlib import Path
from contextlib import asynccontextmanager
import httpx
import uvicorn
from botocore.exceptions import ClientError
from fastapi import Body
from app.core import storage
from app.models.llm import Model, Provider
from app.task_worker import TaskWorker
from tests.generation_canvas_browser_server import app, database, prepare, sessions, get_db

media_dir = Path(os.environ['CANVAS_BROWSER_MEDIA_STORAGE'])
control = {'calls': [], 'release': False}


async def upload(*, key, data, **kwargs):
    (media_dir / sha256(key.encode()).hexdigest()).write_bytes(data.read())


async def download(*, key):
    return (media_dir / sha256(key.encode()).hexdigest()).read_bytes()


async def head(*, key):
    path = media_dir / sha256(key.encode()).hexdigest()
    if not path.exists():
        raise ClientError({'Error': {'Code': 'NoSuchKey'}}, 'HeadObject')
    return storage.StoredFileInfo(key=key, url='unused', size=path.stat().st_size, content_type='video/mp4', extra={})


def provider(request):
    if request.url.host == 'joint.test':
        content = json.loads(request.content)['messages'][1]['content']
        context = json.loads(content[0]['text'])
        if 'left' in context:
            control.setdefault('seams', []).append([item['type'] for item in content[1:]])
            reply = {'outcome': 'nonconforming', 'message': '接缝处换手', 'suggestion': '下一段改回左手',
                     'left': {'description': '左手持物', 'start_ms': 2000, 'end_ms': 3000},
                     'right': {'description': '右手持物', 'start_ms': 0, 'end_ms': 800}}
        else:
            reply = {'results': [{'item_id': row['item_id'], 'outcome': 'conforming', 'message': '可见持物',
                                  'visible_evidence': '手中有方块'} for row in context['requirements']]}
        return httpx.Response(200, json={'choices': [{'index': 0, 'finish_reason': 'stop', 'message': {
            'role': 'assistant', 'content': json.dumps(reply)}}]})
    control['calls'].append({'method': request.method, 'url': str(request.url), 'body': __import__('json').loads(request.content) if request.content else None})
    if request.method == 'POST':
        return httpx.Response(200, json={'task_id': 'video-result', 'id': 'video-result'})
    if request.url.host == 'media.test':
        path = os.environ['CANVAS_VIDEO_FIXTURE']
        if os.environ.get('CANVAS_SECOND_FIXTURE'):
            if control.get('first_delivered'):
                path = os.environ['CANVAS_SECOND_FIXTURE']
            control['first_delivered'] = True
        return httpx.Response(200, content=Path(path).read_bytes(), headers={'Content-Type': 'video/mp4'})
    if not control['release']:
        return httpx.Response(200, json={'status': 'running'})
    return httpx.Response(200, json={'status': 'succeeded', 'content': {'video_url': 'https://media.test/output.mp4'}, 'creations': [{'url': 'https://media.test/output.mp4'}]})


@app.get('/test/video-controls')
async def controls():
    return control


@app.post('/test/video-controls')
async def update_control(body: dict = Body(...)):
    control['release'] = body.get('release', control['release'])
    return control


@asynccontextmanager
async def lifespan(_app):
    storage.upload_file, storage.download_file, storage.get_file_info = upload, download, head
    async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as client:
        worker = TaskWorker(sessions, client=client)
        async def tick():
            while True:
                await worker.tick()
                await asyncio.sleep(.05)
        runner = asyncio.create_task(tick())
        try:
            yield
        finally:
            runner.cancel()
            for job in worker.jobs.values():
                job.cancel()
            await asyncio.gather(runner, *list(worker.jobs.values()), return_exceptions=True)
            worker.text_pool.shutdown(wait=False)


async def seed():
    from app.bootstrap import bootstrap_all_registries
    bootstrap_all_registries()
    await prepare()
    async with sessions.begin() as db:
        db.add_all([Provider(tenant_id="default", id='frames-provider', provider_key='volcengine', name='volcengine', api_key='test', base_url='https://video.test'), Provider(tenant_id="default", id='subjects-provider', provider_key='vidu', name='vidu', api_key='test', base_url='https://video.test')])
        db.add(Provider(tenant_id="default", id='omni-provider', provider_key='kling', name='kling', api_key='test', base_url='https://video.test'))
        await db.flush()
        if os.environ.get('CANVAS_SECOND_FIXTURE'):
            db.add(Provider(tenant_id="default", id='joint-provider', provider_key='aliyun_bailian', name='vision', api_key='test',
                            base_url='https://joint.test/compatible-mode/v1'))
            await db.flush()
            db.add(Model(id='joint-vl', name='qwen3-vl-plus', provider_id='joint-provider', category='text'))
        db.add(Model(id='video-omni', name='kling-3.0', category='video', provider_id='omni-provider',
                     capability_profile={'video_modes': {'subject_reference': {'supported': True, 'reference_kinds': [],
                         'native_audio_output': False, 'audio_switch': False}}}))
        db.add(Model(id='video-turbo', name='kling-3.0-turbo', category='video', provider_id='omni-provider'))
        db.add_all([Model(id='video-frames', name='doubao-seedance', category='video', provider_id='frames-provider'), Model(id='video-subjects', name='viduq2-pro', category='video', provider_id='subjects-provider')])


if __name__ == '__main__':
    media_dir.mkdir(parents=True, exist_ok=True)
    asyncio.run(seed())
    app.router.lifespan_context = lifespan
    app.dependency_overrides[get_db] = database
    uvicorn.run(app, host='127.0.0.1', port=int(os.environ['CANVAS_BROWSER_PORT']))
