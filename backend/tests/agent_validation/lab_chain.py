"""同轮及跨轮归档后，视频首帧必须仍属于原工具输出。"""
import asyncio
import base64
from datetime import UTC, datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
import json
from threading import Event, Thread

import httpx
import pytest
from botocore.exceptions import ClientError
from PIL import Image

from app.core.storage import StoredFileInfo
from app.models.llm import Model, Provider
from app.models.task import Task, TaskOutput
from app.models.studio_prompts_files_timeline import FileItem
from app.task_worker import TaskWorker
from tests.agent_validation.lab_media_submission import _prepare
from tests.agent_validation.lab_safety import state, tool
from tests.chat_events import read_chat_events, wait_for_chat_event
from tests.test_agent_tool_access import local_agent
from tests.test_lab_chat_compaction_api import canvas_client, canvas_file_store, lab


@pytest.fixture
def video_endpoint():
    posts = []

    class Video(BaseHTTPRequestHandler):
        def reply(self, data):
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.end_headers()
            self.wfile.write(json.dumps(data).encode())

        def do_POST(self):
            posts.append(json.loads(self.rfile.read(int(self.headers['Content-Length']))))
            self.reply({'task_id': 'local-video'})

        def do_GET(self):
            self.reply({'state': 'success', 'creations': [{'b64_json': 'dg=='}]})

    with ThreadingHTTPServer(('127.0.0.1', 0), Video) as server:
        thread = Thread(target=server.serve_forever)
        thread.start()
        try:
            yield f'http://127.0.0.1:{server.server_port}', posts
        finally:
            server.shutdown()
            thread.join()


def delayed_archive(monkeypatch, root):
    uploading, release = asyncio.Event(), asyncio.Event()

    async def upload(*, key, data, **_):
        uploading.set()
        await release.wait()
        path = root / key
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data.read())

    async def download(*, key, max_bytes=None):
        if not (root / key).exists():
            raise ClientError({'Error': {'Code': 'NoSuchKey'}}, 'GetObject')
        return (root / key).read_bytes()[:max_bytes]

    async def head(*, key):
        if not (root / key).exists():
            raise ClientError({'Error': {'Code': 'NoSuchKey'}}, 'HeadObject')
        return StoredFileInfo(key=key, url='unused', content_type='image/png', size=(root / key).stat().st_size)

    monkeypatch.setattr('app.core.storage.upload_file', upload)
    monkeypatch.setattr('app.core.storage.download_file', download)
    monkeypatch.setattr('app.core.storage.get_file_info', head)
    return uploading, release


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('change', ['target', 'ordinal', 'model', 'disabled', 'none'])
async def test_first_frame_after_late_archive(lab, local_agent, video_endpoint, monkeypatch, tmp_path, change):
    client, url = lab
    _, receipts, cases, endpoint = local_agent
    await _prepare(client, endpoint, 'video')
    video_url, posts = video_endpoint
    async with client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'local-video')).base_url = video_url
    image = BytesIO()
    Image.new('RGB', (8, 8), 'blue').save(image, format='PNG')
    encoded = base64.b64encode(image.getvalue()).decode()
    uploading, release = delayed_archive(monkeypatch, tmp_path / 'files')
    observed, decide = Event(), Event()

    def video(request):
        result = json.loads(request['messages'][-1]['content'])
        observed.set()
        assert decide.wait(10)
        calls = tool('generate_video', prompt='push', seconds=5, first_frame_id=result['artifacts'][0]['file_id'])
        calls[0]['id'] = 'push'
        return calls

    cases.extend([(tool('generate_image', prompt='rain'), 'tool_calls'), (encoded, 'image'),
                  (video, 'tool_calls'), ('已归档', 'stop')])
    body = {'request_id': 'rain', 'text': '先生成雨景，再用它做首帧推进五秒'}

    async def cards():
        history = (await client.get(url + '/snapshot')).json()['data']['history']
        return [m for m in history['messages'] if m['role'] == 'task']

    assert (await client.post(url + '/turns', json=body)).status_code == 202
    await wait_for_chat_event(client, url, 'rain', 'task.accepted')
    first, = await cards()
    assert first['status'] == 'queued' and not first['media_receipt']['artifacts']
    async with httpx.AsyncClient(trust_env=False) as http:
        worker = TaskWorker(client.canvas_sessions, client=http)
        try:
            await worker.tick()
            await asyncio.wait_for(uploading.wait(), 8)
            assert (await client.post(url + '/turns', json=body)).status_code == 202
            waiting, = await cards()
            assert waiting['task_id'] == first['task_id'] and not waiting['media_receipt']['artifacts']
            assert len(receipts) == 2 and not posts
            assert not any(e['type'] in ('artifact.created', 'turn.completed') for e in await read_chat_events(client, url))
            release.set()
            await asyncio.gather(*worker.jobs.values())
            assert await asyncio.to_thread(observed.wait, 8)
            original, = await cards()
            artifact, = original['media_receipt']['artifacts']
            assert original['task_id'] == first['task_id'] and artifact['ordinal'] == 0
            # 同一游标重复补读归档通知，再按原命令核实，不能触发第二次派发。
            notifications = await read_chat_events(client, url)
            assert sum(e['type'] == 'artifact.created' for e in notifications) == 1
            assert notifications == await read_chat_events(client, url)
            assert (await client.post(url + '/turns', json=body)).status_code == 202
            async with client.canvas_sessions.begin() as db:
                if change == 'target':
                    (await db.get(Task, first['task_id'])).target_removed = True
                if change == 'ordinal':
                    await db.delete(await db.get(TaskOutput, (first['task_id'], 0)))
                    await db.flush()
                    db.add(TaskOutput(task_id=first['task_id'], ordinal=1, file_id=artifact['file_id']))
                if change == 'model':
                    (await db.get(Model, 'canvas-video')).name = 'viduq3'
                if change == 'disabled':
                    (await db.get(Model, 'canvas-video')).capability_profile = {
                        'video_modes': {'first_frame': {'supported': False}}}
            decide.set()
            async with asyncio.timeout(12):
                while True:
                    await worker.tick()
                    await asyncio.gather(*worker.jobs.values())
                    events = await read_chat_events(client, url)
                    if any(e['type'] in ('turn.completed', 'turn.failed') for e in events):
                        break
                    await asyncio.sleep(.05)
        finally:
            release.set()
            decide.set()
            worker.text_pool.shutdown(wait=True)
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    accepted = [e for e in events if e['type'] == 'task.accepted']
    if change != 'none':
        assert not posts and len(accepted) == 1 and len(await cards()) == 1
        assert events[-1]['type'] == 'turn.failed'
        return
    assert len(accepted) == 2 and len(receipts) == 4
    assert events[-1]['type'] == 'turn.completed'
    assert [e['payload']['tool_call_id'] for e in accepted] == ['rain-one', 'push']
    assert events == await read_chat_events(client, url)
    sent, = posts
    assert sent['model'] == 'viduq2' and sent['duration'] == 5 and sent['aspect_ratio'] == '16:9'
    assert sent['images'] == ['data:image/png;base64,' + encoded]
    source, clip = await cards()
    assert source['status'] == clip['status'] == 'succeeded'
    assert source['media_receipt']['artifacts'] == [artifact]
    assert clip['media_receipt']['references'] == [
        {'role': 'frames.first', 'ordinal': 0, 'file_id': artifact['file_id']}]
    assert (await client.get('/api/v1/studio/files/' + artifact['file_id'] + '/download')).content == image.getvalue()


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('blocked', ['failed', 'cancelled', 'unreadable'])
async def test_blocked_frame_keeps_independent_image(lab, local_agent, video_endpoint, monkeypatch, tmp_path, blocked):
    client, url = lab
    _, receipts, cases, endpoint = local_agent
    await _prepare(client, endpoint, 'video')
    video_url, posts = video_endpoint
    async with client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'local-video')).base_url = video_url
    image = BytesIO()
    Image.new('RGB', (8, 8), 'blue').save(image, format='PNG')
    encoded = base64.b64encode(image.getvalue()).decode()
    root = tmp_path / 'files'
    _, release = delayed_archive(monkeypatch, root)
    release.set()
    independent = tool('generate_image', prompt='rain', submit_only=blocked == 'cancelled')
    independent[0]['id'] = 'independent'
    cases.append((independent, 'tool_calls'))
    if blocked != 'cancelled':
        cases.append((encoded, 'image'))
    cases.append((tool('generate_image', prompt='rain'), 'tool_calls'))
    original = set()
    if blocked == 'failed':
        cases.append(('rejected', 400))
    elif blocked == 'unreadable':
        cases.append((encoded, 'image'))

    def video(request):
        result = json.loads(request['messages'][-1]['content'])
        frame = ''
        if blocked == 'unreadable':
            frame = result['artifacts'][0]['file_id']
            path, = {p for p in root.rglob('*') if p.is_file()} - original
            path.unlink()
        calls = tool('generate_video', prompt='push', seconds=5, first_frame_id=frame)
        calls[0]['id'] = 'push'
        return calls

    cases.append((video, 'tool_calls'))
    if blocked == 'cancelled':
        cases.append((encoded, 'image'))
    goal = '只提交' if blocked == 'cancelled' else '单独交付'
    body = {'request_id': 'chain', 'text': f'两张雨景，第一张{goal}，第二张作为视频首帧'}
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    first = await wait_for_chat_event(client, url, 'chain', 'task.accepted')
    async with httpx.AsyncClient(trust_env=False) as http:
        worker = TaskWorker(client.canvas_sessions, client=http)
        try:
            if blocked != 'cancelled':
                await worker.tick()
                await asyncio.gather(*worker.jobs.values())
            second = await wait_for_chat_event(client, url, 'chain', 'task.accepted', after=first['cursor'])
            original.update(p for p in root.rglob('*') if p.is_file())
            if blocked == 'cancelled':
                assert (await client.post('/api/v1/film/tasks/' + second['payload']['task_id'] + '/cancel', json={})).is_success
                await wait_for_chat_event(client, url, 'chain', 'turn.failed', 'turn.completed')
                assert json.loads(receipts[1]['request']['messages'][-1]['content'])['status'] == 'queued'
            async with asyncio.timeout(12):
                while True:
                    await worker.tick()
                    await asyncio.gather(*worker.jobs.values())
                    events = await read_chat_events(client, url)
                    if any(e['type'] in ('turn.completed', 'turn.failed') for e in events):
                        break
                    await asyncio.sleep(.05)
        finally:
            worker.text_pool.shutdown(wait=True)
    history = (await client.get(url + '/snapshot')).json()['data']['history']
    assert not posts and sum(e['type'] == 'task.accepted' for e in events) == 2
    assert any(e['type'] == 'turn.failed' for e in events)
    assert not any(e['type'] == 'turn.completed' for e in events)
    source, frame = [m for m in history['messages'] if m['role'] == 'task']
    assert source['status'] == 'succeeded'
    assert frame['status'] == ('succeeded' if blocked == 'unreadable' else blocked)
    assert len(receipts) == (4 if blocked == 'cancelled' else 5)
    file_id = source['media_receipt']['artifacts'][0]['file_id']
    assert (await client.get('/api/v1/studio/files/' + file_id + '/download')).content == image.getvalue()
    error, = [e['payload']['error'] for e in events if e['type'] == 'turn.failed']
    assert '视频' in error and '首帧' in error
    assert any(m['content'] == error for m in history['messages'] if m['role'] == 'assistant')


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('change', ['removed', 'attached-removed', 'withdrawn', 'other-session', 'none'])
async def test_new_turn_uses_original_archived_frame(lab, local_agent, video_endpoint, monkeypatch, tmp_path, change):
    client, url = lab
    _, receipts, cases, endpoint = local_agent
    await _prepare(client, endpoint, 'video')
    video_url, posts = video_endpoint
    async with client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'local-video')).base_url = video_url
    image = BytesIO()
    Image.new('RGB', (8, 8), 'blue').save(image, format='PNG')
    encoded = base64.b64encode(image.getvalue()).decode()
    _, release = delayed_archive(monkeypatch, tmp_path / 'files')
    release.set()

    async def cards(session_url):
        history = (await client.get(session_url + '/snapshot')).json()['data']['history']
        return [m for m in history['messages'] if m['role'] == 'task']

    async def finish(worker, session_url, turn):
        async with asyncio.timeout(12):
            while True:
                await worker.tick()
                await asyncio.gather(*worker.jobs.values())
                for event in await read_chat_events(client, session_url):
                    if event['turn_id'] == turn and event['type'] in ('turn.completed', 'turn.failed'):
                        return event
                await asyncio.sleep(.05)

    async with httpx.AsyncClient(trust_env=False) as http:
        worker = TaskWorker(client.canvas_sessions, client=http)
        try:
            cases.extend([(tool('generate_image', prompt='rain'), 'tool_calls'), (encoded, 'image'), ('已归档', 'stop')])
            first = {'request_id': 'rain', 'text': '生成雨景'}
            assert (await client.post(url + '/turns', json=first)).status_code == 202
            assert (await finish(worker, url, 'rain'))['type'] == 'turn.completed'
            original, = await cards(url)
            file_id = original['media_receipt']['artifacts'][0]['file_id']
            previous = await state(client, url, first)
            choice = file_id
            if change == 'other-session':
                base = '/api/v1/studio'
                session = await client.post(base + '/experiment-sessions', json={'lab_type': 'chat'})
                other = session.json()['data']['id']
                other_url = f'{base}/chat/sessions/chat/{other}'
                assert (await client.patch(f'{base}/chat/sessions/lab/{other}/models', json={'text': 'lab-text'})).is_success
                cases.extend([(tool('generate_image', prompt='rain'), 'tool_calls'), (encoded, 'image'), ('已归档', 'stop')])
                assert (await client.post(other_url + '/turns', json=first)).status_code == 202
                assert (await finish(worker, other_url, 'rain'))['type'] == 'turn.completed'
                other_card, = await cards(other_url)
                choice = other_card['media_receipt']['artifacts'][0]['file_id']
                assert choice != file_id
                async with client.canvas_sessions.begin() as db:
                    (await db.get(FileItem, choice)).name = (await db.get(FileItem, file_id)).name
            before = len(receipts)
            observed, decide = Event(), Event()

            def video(request):
                observed.set()
                assert decide.wait(10)
                return tool('generate_video', prompt='push', seconds=5, first_frame_id=choice)

            cases.extend([(video, 'tool_calls'), ('已生成视频', 'stop')])
            body = {'request_id': 'push', 'text': '用上轮的雨景作为首帧推进五秒'}
            if change == 'attached-removed':
                body['file_ids'] = [file_id]
            assert (await client.post(url + '/turns', json=body)).status_code == 202
            assert await asyncio.to_thread(observed.wait, 8)
            if change in ('removed', 'attached-removed'):
                async with client.canvas_sessions.begin() as db:
                    (await db.get(Task, original['task_id'])).target_removed = True
            if change == 'withdrawn':
                async with client.canvas_sessions.begin() as db:
                    (await db.get(FileItem, file_id)).delete_requested_at = datetime.now(UTC)
            decide.set()
            end = await finish(worker, url, 'push')
        finally:
            worker.text_pool.shutdown(wait=True)
    prompt = str(receipts[before]['request']['messages'])
    assert file_id in prompt and original['task_id'] in prompt
    if change == 'other-session':
        assert choice not in prompt
    assert await state(client, url, first) == previous
    if change != 'none':
        assert not posts and len(await cards(url)) == 1
        assert end['type'] == 'turn.failed' and end['payload']['error']
        return
    assert end['type'] == 'turn.completed' and len(receipts) == 5
    source, clip = await cards(url)
    assert source == original and clip['status'] == 'succeeded'
    assert clip['media_receipt']['references'] == [{'role': 'frames.first', 'ordinal': 0, 'file_id': file_id}]
    sent, = posts
    assert sent['images'] == ['data:image/png;base64,' + encoded]
    current = await state(client, url, body)
    assert current['operation_id'] != previous['operation_id']
    for progress in (previous, current):
        settled = progress['layers']['operation']['settled']
        assert (settled['requests'], settled['tools']) == (2, 1)


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_last_submission_does_not_claim_archive_or_downstream(lab, local_agent, monkeypatch, tmp_path):
    from sqlalchemy.orm.attributes import flag_modified
    from app.services.chat.artifact_revisions import user_turn

    client, url = lab
    _, receipts, cases, endpoint = local_agent
    await _prepare(client, endpoint, 'image')
    started, release = Event(), Event()

    def submit(_request):
        started.set()
        assert release.wait(8)
        return tool('generate_image', prompt='rain', submit_only=True)

    image = BytesIO()
    Image.new('RGB', (8, 8), 'blue').save(image, format='PNG')
    _, allow_archive = delayed_archive(monkeypatch, tmp_path / 'files')
    allow_archive.set()
    cases.extend([(submit, 'tool_calls'), (base64.b64encode(image.getvalue()).decode(), 'image')])
    body = {'request_id': 'last', 'text': '/imagegen 雨景，只提交'}
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    try:
        assert await asyncio.to_thread(started.wait, 6)
        async with client.canvas_sessions.begin() as db:
            row = await user_turn(db, url.rsplit('/', 1)[1], 'last')
            row.payload['_execution_progress']['layers']['operation']['limits']['requests'] = 1
            flag_modified(row, 'payload')
    finally:
        release.set()
    end = await wait_for_chat_event(client, url, 'last', 'turn.completed', 'turn.failed')
    assert end['type'] == 'turn.completed' and len(receipts) == 1

    async def card():
        history = (await client.get(url + '/snapshot')).json()['data']['history']
        task, = [m for m in history['messages'] if m['role'] == 'task']
        return task

    accepted = await card()
    assert accepted['task_id'] in end['payload']['text']
    assert accepted['status'] == 'queued' and not accepted['media_receipt']['artifacts']
    async with httpx.AsyncClient(trust_env=False) as http:
        worker = TaskWorker(client.canvas_sessions, client=http)
        try:
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
        finally:
            worker.text_pool.shutdown(wait=True)
    archived = await card()
    assert archived['task_id'] == accepted['task_id'] and archived['status'] == 'succeeded'
    artifact, = archived['media_receipt']['artifacts']
    assert (await client.get('/api/v1/studio/files/' + artifact['file_id'] + '/download')).content == image.getvalue()
    assert len(receipts) == 2
