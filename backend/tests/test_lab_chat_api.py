"""Drive multimodal conversations through the public API with a controlled provider."""
import json

import httpx
import pytest

from app.models.llm import Model, ModelSettings, Provider
from app.services.task_service import TaskService
from tests.chat_events import wait_for_chat_event
from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # pylint: disable=unused-import


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_lab_simplification_can_deliver_now_or_finish_a_durable_task(canvas_client, monkeypatch):
    """同一项精简可在轮次内返回，也可后台完成并更新原任务消息。"""
    import asyncio
    from app.task_worker import TaskWorker

    async with canvas_client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).api_key = 'local'
        (await db.get(Model, 'canvas-text')).capability_profile = {
            'tool_calling': {'declaration': 'supported'}, 'native_streaming': {'declaration': 'unsupported'}}
        db.add(ModelSettings(id=1, default_text_model_id='canvas-text'))
    original_send = httpx.AsyncClient.send
    replies, analysis_calls = [], []
    source = '昨晚下了一整夜的雨，天亮后终于停了。'
    expected = {'simplified_script_text': '天亮时雨停了。', 'simplification_summary': '保留天气转折。'}

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await original_send(client, request, **kwargs)
        body = json.loads(request.content)
        messages = body['messages']
        names = {entry['function']['name'] for entry in body.get('tools', [])}
        if any('智能精简剧本Agent' in str(msg.get('content', '')) for msg in messages):
            assert source in json.dumps(messages, ensure_ascii=False)
            analysis_calls.append(source)
            answer = {'role': 'assistant', 'content': json.dumps(expected, ensure_ascii=False)}
            if names:
                called = next(iter(names))
                answer = {'role': 'assistant', 'tool_calls': [{'id': 'structured', 'type': 'function',
                           'function': {'name': called, 'arguments': json.dumps(expected, ensure_ascii=False)}}]}
        else:
            assert {'simplify_script', 'submit_analysis_task'} <= names
            if messages[-1]['role'] == 'tool':
                replies.append(json.loads(messages[-1]['content']))
                answer = {'role': 'assistant', 'content': '已收到结果或回执'}
            else:
                background = '后台' in messages[-1]['content']
                args = {'script_text': source}
                if background:
                    args['operation'] = 'script_simplify'
                answer = {'role': 'assistant', 'tool_calls': [{'id': 'same-provider-call-id', 'type': 'function',
                           'function': {'name': 'submit_analysis_task' if background else 'simplify_script',
                                        'arguments': json.dumps(args, ensure_ascii=False)}}]}
        return httpx.Response(200, request=request, json={'choices': [{'index': 0, 'message': answer,
                'finish_reason': 'tool_calls' if 'tool_calls' in answer else 'stop'}]})

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    session = await canvas_client.post('/api/v1/studio/experiment-sessions', json={'lab_type': 'chat'})
    url = '/api/v1/studio/chat/sessions/chat/' + session.json()['data']['id']
    for turn_id, text in [('analysis-now', '直接精简原文' + source), ('analysis-background', '后台精简这份原文\n' + source)]:
        body = {'request_id': turn_id, 'text': text}
        response = await canvas_client.post(url + '/turns', json=body)
        assert response.status_code == 202
        await wait_for_chat_event(canvas_client, url, turn_id, 'turn.completed')
        assert (await canvas_client.post(url + '/turns', json=body)).status_code == 202

    assert replies[0] == expected and len(analysis_calls) == 1
    receipt = replies[1]
    assert receipt['status'] == 'queued'
    tasks = (await canvas_client.get(url + '/snapshot')).json()['data']['history']['messages']
    task, = [row for row in tasks if row['role'] == 'task']
    assert task['task_id'] == receipt['task_id']
    assert task['payload']['modality'] == 'analysis'
    assert task['payload']['turn_id'] == 'analysis-background'
    assert task['payload']['tool_call_id'] == 'same-provider-call-id'
    assert not task['payload'].get('result')

    async with httpx.AsyncClient() as model_client:
        worker = TaskWorker(canvas_client.canvas_sessions, client=model_client)
        try:
            await worker.tick()
            await asyncio.gather(*list(worker.jobs.values()))
        finally:
            worker.text_pool.shutdown(wait=True)
    public = (await canvas_client.get(f"/api/v1/film/tasks/{task['task_id']}/result")).json()['data']
    assert public['status'] == 'succeeded' and public['result'] == expected
    from app.services.chat.artifact_revisions import user_turn
    from app.models.task import Task
    async with canvas_client.canvas_sessions.begin() as db:
        turn = await user_turn(db, session.json()['data']['id'], 'analysis-background')
        progress = turn.payload['_execution_progress']
        for layer in progress['layers'].values():
            assert layer['settled']['tools'] == 1
            assert layer['settled']['requests'] == 2
        execution = (await db.get(Task, task['task_id'])).execution_progress
        assert execution['layers']['operation']['settled']['requests'] == 1
    after = (await canvas_client.get(url + '/snapshot')).json()['data']['history']
    updated, = [row for row in after['messages'] if row['role'] == 'task']
    assert updated['id'] == task['id'] and updated['payload']['result'] == expected
    assert after['active_turn'] is None and len(replies) == len(analysis_calls) == 2
    events = (await canvas_client.get(url + '/events', params={'follow': False})).text
    assert 'event: message.recorded' in events and expected['simplified_script_text'] in events


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_lab_waits_for_generated_image_and_uses_its_file_once_for_video(canvas_client, monkeypatch):
    import asyncio
    from botocore.exceptions import ClientError
    from app.task_worker import TaskWorker

    async with canvas_client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).api_key = 'local'
        (await db.get(Model, 'canvas-text')).capability_profile = {
            'tool_calling': {'declaration': 'supported'}, 'native_streaming': {'declaration': 'unsupported'}}
        db.add(Provider(id='chain-video-provider', provider_key='vidu', name='Vidu', api_key='local',
                        base_url='https://video.test'))
        await db.flush()
        video = await db.get(Model, 'canvas-video')
        video.name, video.provider_id = 'viduq2', 'chain-video-provider'
        db.add(ModelSettings(id=1, default_text_model_id='canvas-text', default_image_model_id='canvas-image',
                             default_video_model_id=video.id))
    blobs = {}
    original_send = httpx.AsyncClient.send
    chosen_images, submitted_media = [], []

    async def upload(*, key, data, **_):
        blobs[key] = data.read()

    async def download(*, key, max_bytes=None):
        return blobs[key][:max_bytes]

    async def head(**_):
        raise ClientError({'Error': {'Code': 'NoSuchKey'}}, 'HeadObject')

    def tool_call(name, arguments):
        return {'role': 'assistant', 'tool_calls': [{'id': name, 'type': 'function',
                'function': {'name': name, 'arguments': json.dumps(arguments)}}]}

    async def chat(client, request, **kwargs):
        if request.url.host != 'example.test' or 'chat/completions' not in request.url.path:
            return await original_send(client, request, **kwargs)
        latest = json.loads(request.content)['messages'][-1]
        if latest['role'] != 'tool':
            message = tool_call('generate_image', {'prompt': 'rain'})
        elif latest['tool_call_id'] == 'generate_image':
            receipt = json.loads(latest['content'])
            assert receipt['status'] == 'succeeded'
            image, = receipt['artifacts']
            chosen_images.append(image['file_id'])
            message = tool_call('generate_video', {'prompt': 'push in', 'first_frame_id': image['file_id'],
                                                   'seconds': 4})
        else:
            receipt = json.loads(latest['content'])
            assert receipt['status'] == 'succeeded' and receipt['artifacts'][0]['media_type'] == 'video'
            message = {'role': 'assistant', 'content': '图片与视频已完成'}
        return httpx.Response(200, request=request, json={'choices': [{'index': 0, 'message': message,
            'finish_reason': 'tool_calls' if 'tool_calls' in message else 'stop'}]})

    def generate(request):
        if request.method == 'GET':
            assert request.url.path.endswith('/chain-remote-video/creations')
            return httpx.Response(200, json={'state': 'success', 'creations': [{'b64_json': 'dg=='}]})
        payload = json.loads(request.content)
        submitted_media.append((request.url.host, payload))
        if request.url.host == 'example.test':
            return httpx.Response(200, json={'data': [{'b64_json': 'YQ=='}]})
        return httpx.Response(200, json={'task_id': 'chain-remote-video'})

    monkeypatch.setattr('app.core.storage.upload_file', upload)
    monkeypatch.setattr('app.core.storage.download_file', download)
    monkeypatch.setattr('app.core.storage.get_file_info', head)
    monkeypatch.setattr(httpx.AsyncClient, 'send', chat)
    session = await canvas_client.post('/api/v1/studio/experiment-sessions', json={'lab_type': 'chat'})
    url = '/api/v1/studio/chat/sessions/chat/' + session.json()['data']['id']
    body = {'request_id': 'chain', 'text': '先生成雨夜图，再用它作为视频首帧'}
    assert (await canvas_client.post(url + '/turns', json=body)).status_code == 202
    async with httpx.AsyncClient(transport=httpx.MockTransport(generate)) as client:
        worker = TaskWorker(canvas_client.canvas_sessions, client=client)
        try:
            async with asyncio.timeout(10):
                while True:
                    state = (await canvas_client.get(url + '/snapshot')).json()['data']['history']
                    if state['active_turn'] is None:
                        break
                    await worker.tick()
                    await asyncio.gather(*list(worker.jobs.values()))
                    await asyncio.sleep(.05)
        finally:
            worker.text_pool.shutdown(wait=True)
    image, video = [row['media_receipt'] for row in state['messages'] if row['role'] == 'task']
    assert image['status'] == video['status'] == 'succeeded'
    assert chosen_images == [image['artifacts'][0]['file_id']]
    assert [reference['file_id'] for reference in video['references']] == chosen_images
    assert [host for host, _ in submitted_media] == ['example.test', 'video.test']
    assert submitted_media[1][1]['images'] == ['data:image/png;base64,YQ==']
    assert len(blobs) == 2 and state['messages'][-1]['content'] == '图片与视频已完成'


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('insert_returning', [True, False], ids=['returning', 'no-returning'])
async def test_lab_chat_replays_messages_and_uses_previous_turn(canvas_client, monkeypatch, insert_returning):
    # MySQL does not return server-generated timestamps as part of an INSERT.
    monkeypatch.setattr(canvas_client.canvas_sessions.kw['bind'].dialect, 'insert_returning', insert_returning)
    async with canvas_client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).api_key = 'local'
        (await db.get(Model, 'canvas-text')).capability_profile = {
            'native_streaming': {'declaration': 'unsupported'}}
        db.add(ModelSettings(id=1, default_text_model_id='canvas-text'))
    original = httpx.AsyncClient.send
    prompts = []

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await original(client, request, **kwargs)
        body = json.loads(request.content)
        assert not body.get('stream')
        prompts.append(body['messages'])
        return httpx.Response(200, request=request, json={
            'id': 'msg', 'choices': [{'index': 0, 'finish_reason': 'stop',
                                      'message': {'role': 'assistant', 'content': '霓虹'}}]})

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    created = await canvas_client.post('/api/v1/studio/experiment-sessions', json={'lab_type': 'chat'})
    assert created.status_code == 201, created.text
    url = '/api/v1/studio/chat/sessions/chat/' + created.json()['data']['id']
    for request_id, prompt in [('first', '雨夜'), ('next', '接着说')]:
        body = {'request_id': request_id, 'text': prompt}
        sent = await canvas_client.post(url + '/turns', json=body)
        assert sent.status_code == 202, sent.text
        repeat = await canvas_client.post(url + '/turns', json=body)
        assert repeat.status_code == 202
        assert sent.json()['data']['turn_id'] == request_id
        assert repeat.json()['data']['cursor'] == sent.json()['data']['cursor']
        completed = await wait_for_chat_event(canvas_client, url, request_id, 'turn.completed')
        assert completed['payload']['message']['created_at']
        assert completed['payload']['message']['updated_at']
        timing = completed['payload']['message']['payload']['turn_timing']
        assert timing['finished_at_ms'] >= timing['accepted_at_ms']
    assert len(prompts) == 2 and any(m['content'] == '雨夜' for m in prompts[1])
    snapshot = (await canvas_client.get(url + '/snapshot')).json()['data']['history']
    assert not snapshot['active_turn'] and snapshot['models']['text'] == 'canvas-text'
    assert [m['content'] for m in snapshot['messages']] == ['雨夜', '霓虹', '接着说', '霓虹']
    assert snapshot['messages'][-1]['payload']['turn_timing'] == timing
    events = await canvas_client.get(url + '/events', params={'follow': False})
    assert 'event: turn.completed' in events.text


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_chat_admission_stop_and_independent_session(canvas_client, monkeypatch):
    import asyncio
    async with canvas_client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).api_key = 'local'
        (await db.get(Model, 'canvas-text')).capability_profile = {
            'native_streaming': {'declaration': 'unsupported'}}
        db.add(ModelSettings(id=1, default_text_model_id='canvas-text'))
    entered, resume = asyncio.Event(), asyncio.Event()
    original = httpx.AsyncClient.send

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await original(client, request, **kwargs)
        if 'pause' in request.content.decode():
            entered.set()
            await resume.wait()
        return httpx.Response(200, request=request, json={'choices': [{'index': 0, 'finish_reason': 'stop',
                          'message': {'role': 'assistant', 'content': 'reply'}}]})

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    async def create():
        result = await canvas_client.post('/api/v1/studio/experiment-sessions', json={'lab_type': 'chat'})
        return '/api/v1/studio/chat/sessions/chat/' + result.json()['data']['id']

    first, second = await create(), await create()
    command = {'request_id': 'one', 'text': 'pause'}
    active = asyncio.create_task(canvas_client.post(first + '/turns', json=command))
    try:
        await asyncio.wait_for(entered.wait(), 8)
        admitted = await asyncio.wait_for(asyncio.shield(active), 2)
        assert set(admitted.json()['data']) == {'session_id', 'turn_id', 'cursor'}
        # A paused provider must leave the database pool available to SSE and stop requests.
        assert canvas_client.canvas_sessions.kw['bind'].pool.checkedout() == 0
        stream = await canvas_client.get(first + '/events', params={
            'follow': False, 'after': admitted.json()['data']['cursor']})
        assert 'event: turn.accepted' in stream.text
        assert 'event: turn.completed' not in stream.text
        assert (await canvas_client.get(first + '/snapshot')).json()['data']['history']['active_turn'] == 'one'
        assert (await canvas_client.post(first + '/turns', json=command)).status_code == 202
        another = {'request_id': 'two', 'text': 'new'}
        assert (await canvas_client.post(first + '/turns', json=another)).status_code == 409
        assert (await canvas_client.post(second + '/turns', json=another)).status_code == 202
        stopped = await canvas_client.post(first.replace('/sessions/chat/', '/sessions/lab/') + '/turns/one/stop')
        assert stopped.json()['data']['active_turn'] is None
    finally:
        resume.set()
        await active
    snapshot = (await canvas_client.get(first + '/snapshot')).json()['data']['history']
    assert [m['status'] for m in snapshot['messages'] if m['role'] == 'assistant'] == ['stopped']


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_stopped_tool_accepts_late_terminal_without_reopening_turn(canvas_client, monkeypatch):
    import asyncio
    from langchain_core.tools import tool
    from app.services.chat.media_tools import LaboratoryMediaTools

    async with canvas_client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).api_key = 'local'
        (await db.get(Model, 'canvas-text')).capability_profile = {
            'tool_calling': {'declaration': 'supported'}, 'native_streaming': {'declaration': 'unsupported'}}
        db.add(ModelSettings(id=1, default_text_model_id='canvas-text', default_image_model_id='canvas-image'))
    entered, release = asyncio.Event(), asyncio.Event()

    def delayed_tool(_):
        @tool
        async def generate_image() -> str:
            """Execute a delayed tool for this conversation."""
            entered.set()
            await release.wait()
            return 'finished'
        return generate_image

    monkeypatch.setattr(LaboratoryMediaTools, 'image', delayed_tool)
    original = httpx.AsyncClient.send

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await original(client, request, **kwargs)
        body = json.loads(request.content)
        result = any(message['role'] == 'tool' for message in body['messages'])
        message = {'role': 'assistant', 'content': 'late reply'} if result else {
            'role': 'assistant', 'tool_calls': [{'id': 'late-call', 'type': 'function',
            'function': {'name': 'generate_image', 'arguments': '{}'}}]}
        return httpx.Response(200, request=request, json={'choices': [{'index': 0,
            'finish_reason': 'stop' if result else 'tool_calls', 'message': message}]})

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    base = '/api/v1/studio'
    session = (await canvas_client.post(base + '/experiment-sessions', json={'lab_type': 'chat'})).json()['data']
    session_id = session['id']
    url = f'{base}/chat/sessions/chat/{session_id}'
    response = await canvas_client.post(url + '/turns', json={'request_id': 'late', 'text': '生成结果'})
    assert response.status_code == 202
    try:
        await asyncio.wait_for(entered.wait(), 5)
        stop = await canvas_client.post(f'{base}/chat/sessions/lab/{session_id}/turns/late/stop')
        stopped = stop.json()['data']
        assert stopped['active_turn'] is None
        call, = stopped['tool_calls']['late']
        assert call['id'] == 'late-call' and call['state'] == 'unconfirmed'
        assert call.get('active_since') is None
        stopped_reply, = [row for row in stopped['messages'] if row['role'] == 'assistant']
        assert stopped_reply['status'] == 'stopped' and stopped_reply['content'] == ''
    finally:
        release.set()
    late = await wait_for_chat_event(canvas_client, url, 'late', 'tool.completed')
    assert late['payload']['tool_call_id'] == 'late-call'
    history = (await canvas_client.get(url + '/snapshot')).json()['data']['history']
    late_call, = history['tool_calls']['late']
    assert late_call['state'] == 'completed' and late_call['started_at'] == call['started_at']
    assert late_call['duration_ms'] == late['payload']['duration_ms']
    assert history['active_turn'] is None
    assert [row['content'] for row in history['messages'] if row['role'] == 'assistant'] == ['']


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler'], indirect=True)
async def test_media_understanding_is_checked_before_turn_admission(canvas_client):
    async with canvas_client.canvas_sessions.begin() as db:
        model = await db.get(Model, 'canvas-text')
        model.capability_profile = {'image_inputs': False, 'tool_calling': False}
        db.add(ModelSettings(id=1, default_text_model_id='canvas-text'))
    file = await canvas_client.post('/api/v1/studio/files/upload', files={'file': ('scene.png', b'picture', 'image/png')})
    created = await canvas_client.post('/api/v1/studio/experiment-sessions', json={'lab_type': 'chat'})
    url = '/api/v1/studio/chat/sessions/chat/' + created.json()['data']['id']
    lab_url = '/api/v1/studio/chat/sessions/lab/' + created.json()['data']['id']
    prefs = await canvas_client.patch(lab_url + '/models', json={'image': 'canvas-image', 'video': 'canvas-video'})
    assert prefs.json()['data'] == {'text': 'canvas-text', 'image': 'canvas-image', 'video': 'canvas-video'}
    response = await canvas_client.post(url + '/turns', json={
        'request_id': 'analyze', 'text': '分析图片', 'file_ids': [file.json()['data']['id']]})
    assert response.status_code == 422 and 'ASSISTANT_MODEL_INPUT_UNSUPPORTED' in response.text
    snapshot = (await canvas_client.get(url + '/snapshot')).json()['data']['history']
    assert not snapshot['active_turn'] and not snapshot['messages'] and snapshot['models'] == prefs.json()['data']


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_native_text_stream_publishes_real_model_chunks(canvas_client, monkeypatch):
    async with canvas_client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).api_key = 'local'
        model = await db.get(Model, 'canvas-text')
        model.capability_profile = None
        db.add(ModelSettings(id=1, default_text_model_id=model.id))
    original = httpx.AsyncClient.send

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await original(client, request, **kwargs)
        body = json.loads(request.content)
        assert body['stream']
        assert not {'generate_image', 'generate_video'} & {tool['function']['name'] for tool in body['tools']}
        chunks = [{'choices': [{'index': 0, 'delta': {'content': part}}]} for part in ('rain', 'fall')]
        return httpx.Response(200, request=request, headers={'content-type': 'text/event-stream'},
                              content=''.join('data: ' + json.dumps(chunk) + '\n\n' for chunk in chunks)
                              + 'data: [DONE]\n\n')

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    created = await canvas_client.post('/api/v1/studio/experiment-sessions', json={'lab_type': 'chat'})
    url = '/api/v1/studio/chat/sessions/chat/' + created.json()['data']['id']
    reply = await canvas_client.post(url + '/turns', json={'text': 'weather', 'request_id': 'stream'})
    assert reply.status_code == 202, reply.text
    completed = await wait_for_chat_event(canvas_client, url, 'stream', 'turn.completed')
    assert completed['payload']['text'] == 'rainfall'
    stream = await canvas_client.get(url + '/events', params={'follow': 'false'})
    events = [json.loads(line[6:]) for line in stream.text.splitlines() if line.startswith('data: ')]
    assert [e['payload'] for e in events if e['type'] == 'message.updated'] == [
        {'mode': 'replace', 'text': 'rain'}, {'mode': 'replace', 'text': 'rainfall'}]
    assert events[-1]['payload']['text'] == 'rainfall'
    assert events[-1]['payload']['message']['content'] == 'rainfall'


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('action', ['submit', 'oversized', 'fallback', 'wait', 'fail', 'stop', 'invalid'])
async def test_chat_model_submits_requested_image_and_receives_task_receipt(canvas_client, monkeypatch, action):
    import asyncio
    from app.task_worker import TaskWorker
    windows = {'oversized': 4096, 'fallback': 4096}
    if action == 'fallback':
        # 保留原 512 窗口的单条结果配额，整轮越限另由 lab_safety 验证。
        monkeypatch.setattr('app.services.chat.tool_results.MAX_TOOL_RESULT_TOKENS', 128)
    async with canvas_client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).api_key = 'local'
        (await db.get(Model, 'canvas-text')).capability_profile = {
            'tool_calling': {'declaration': 'supported'}, 'native_streaming': {'declaration': 'unsupported'},
            **({'max_input_tokens': windows[action]} if action in windows else {})}
        db.add(ModelSettings(id=1, default_text_model_id='canvas-text', default_image_model_id='canvas-image'))
    original = httpx.AsyncClient.send
    calls = []
    submit_only = action == 'submit' or action in windows

    async def respond(client, request, **kwargs):
        if request.url.host != 'example.test' or 'chat/completions' not in request.url.path:
            return await original(client, request, **kwargs)
        body = json.loads(request.content)
        calls.append(body)
        assert [tool['function']['name'] for tool in body['tools']] == [
            'generate_image', 'read_tool_result', 'simplify_script', 'submit_analysis_task']
        if body['messages'][-1]['role'] == 'tool':
            answer = {'role': 'assistant', 'content': '已提交'}
        elif body['messages'][-1]['content'] in ('查看受理回执', '查看任务进度'):
            view = 'original' if body['messages'][-1]['content'] == '查看受理回执' else 'current'
            answer = {'role': 'assistant', 'tool_calls': [{'id': 'read-receipt', 'type': 'function', 'function': {
                'name': 'read_tool_result', 'arguments': json.dumps({
                    'turn_id': 'illustrate', 'tool_call_id': 'rain-one', 'view': view,
                }),
            }}]}
        else:
            answer = {'role': 'assistant', 'tool_calls': [{'id': 'rain-one', 'type': 'function',
                'function': {'name': 'generate_image', 'arguments': json.dumps({
                    'prompt': 'rain' * (520 if action in windows else 1),
                    'reference_file_ids': ['missing'] if action == 'invalid' else [], 'submit_only': submit_only,
                })}}]}
        return httpx.Response(200, request=request, json={'choices': [{'index': 0,
            'finish_reason': 'tool_calls' if 'tool_calls' in answer else 'stop', 'message': answer}]})

    monkeypatch.setattr(httpx.AsyncClient, 'send', respond)
    created = await canvas_client.post('/api/v1/studio/experiment-sessions', json={'lab_type': 'chat'})
    url = '/api/v1/studio/chat/sessions/chat/' + created.json()['data']['id']
    lab_url = '/api/v1/studio/chat/sessions/lab/' + created.json()['data']['id']
    body = {'request_id': 'illustrate', 'text': '给雨夜街景配幅插画，只提交任务'}
    sending = asyncio.create_task(canvas_client.post(url + '/turns', json=body))
    if action == 'invalid':
        result = await sending
        assert result.status_code == 202, result.text
        await wait_for_chat_event(canvas_client, url, 'illustrate', 'turn.failed')
        stream = await canvas_client.get(url + '/events', params={'follow': False})
        tool_events = [json.loads(line[6:]) for line in stream.text.splitlines() if line.startswith('data: ')]
        assert [(e['type'], e['payload']['tool_call_id']) for e in tool_events if e['type'].startswith('tool.')] == [
            ('tool.started', 'rain-one'), ('tool.failed', 'rain-one')]
        snapshot = (await canvas_client.get(url + '/snapshot')).json()['data']['history']
        failed, = [m for m in snapshot['messages'] if m['payload'].get('tool_error')]
        assert failed['content'] == 'Unknown image reference'
        assert failed['payload']['tool_call_id'] == 'rain-one'
        failure, = [event for event in tool_events if event['type'] == 'tool.failed']
        assert set(failure['payload']) == {'tool_call_id', 'tool', 'state', 'started_at', 'duration_ms'}
        assert failure['occurred_at']
        notice, = [event for event in tool_events if event['type'] == 'message.recorded']
        assert notice['detail']['message'] == failed
        call, = snapshot['tool_calls']['illustrate']
        assert call['id'] == 'rain-one' and call['state'] == 'failed'
        assert call['duration_ms'] >= 0
        started, = [event for event in tool_events if event['type'] == 'tool.started']
        assert 'message' not in started['payload']
        return
    if not submit_only:
        async with asyncio.timeout(8):
            while True:
                snap = (await canvas_client.get(url + '/snapshot')).json()['data']['history']
                if any(m['role'] == 'task' for m in snap['messages']):
                    break
                await asyncio.sleep(.04)
        assert snap['active_turn'] == 'illustrate'
        running, = snap['tool_calls']['illustrate']
        assert running['state'] == 'started' and running['started_at']
        if action == 'stop':
            await canvas_client.post(lab_url + '/turns/illustrate/stop')
        else:
            from botocore.exceptions import ClientError

            async def head(**_):
                raise ClientError({'Error': {'Code': 'NoSuchKey'}}, 'HeadObject')

            monkeypatch.setattr('app.core.storage.get_file_info', head)

            def generate(request):
                assert json.loads(request.content)['prompt'] == 'rain'
                if action == 'fail':
                    return httpx.Response(400, json={'error': {'message': 'invalid prompt'}})
                return httpx.Response(200, json={'data': [{'b64_json': 'YQ=='}]})
            async with httpx.AsyncClient(transport=httpx.MockTransport(generate)) as http:
                worker = TaskWorker(canvas_client.canvas_sessions, client=http)
                try:
                    await worker.tick()
                    await asyncio.gather(*list(worker.jobs.values()))
                finally:
                    worker.text_pool.shutdown(wait=True)
    result = await asyncio.wait_for(sending, 8)
    assert result.status_code == 202, result.text
    await wait_for_chat_event(canvas_client, url, 'illustrate', 'turn.completed', 'turn.stopped')
    snap = (await canvas_client.get(url + '/snapshot')).json()['data']['history']
    assert snap['active_turn'] is None
    task, = [m for m in snap['messages'] if m['role'] == 'task']
    receipt = task['media_receipt']
    assert receipt['model_id'] == 'canvas-image'
    if action == 'wait':
        assert receipt['status'] == 'succeeded', receipt['error']
        artifact, = receipt['artifacts']
        assert artifact['file_id'] in calls[-1]['messages'][-1]['content']
    elif action == 'fail':
        assert receipt['status'] == 'failed'
    else:
        assert task['status'] == 'queued'
    if action != 'stop':
        assert calls[-1]['messages'][-1]['tool_call_id'] == 'rain-one'
    if action in windows:
        received = calls[-1]['messages'][-1]['content']
        compact = json.loads(received)
        assert len(received) < 1200
        assert compact['task_id'] == receipt['task_id'] and compact['status'] == 'queued'
        assert compact['result_reference'] == {'turn_id': 'illustrate', 'tool_call_id': 'rain-one'}
        assert compact.get('summary_unavailable', False) is (action == 'fallback')
    assert (await canvas_client.post(url + '/turns', json=body)).status_code == 202
    assert len(calls) == (1 if action == 'stop' else 2)
    events = (await canvas_client.get(url + '/events', params={'follow': False})).text
    assert 'event: task.accepted' in events
    call, = snap['tool_calls']['illustrate']
    assert call['id'] == 'rain-one' and call['name'] == 'generate_image'
    if submit_only or action == 'wait':
        assert call['state'] == 'completed' and call['duration_ms'] >= 0
    if action == 'wait':
        assert call['duration_ms'] >= 100
    if action != 'stop':
        assert ('event: tool.failed' if action == 'fail' else 'event: tool.completed') in events
    if action == 'oversized':
        async with canvas_client.canvas_sessions.begin() as db:
            assert await TaskService(db).claim(receipt['task_id'], worker_id='receipt-test')
        for request_id, prompt, status in (('original', '查看受理回执', 'queued'), ('current', '查看任务进度', 'running')):
            result = await canvas_client.post(url + '/turns', json={'text': prompt, 'request_id': request_id})
            assert result.status_code == 202, result.text
            event = await wait_for_chat_event(canvas_client, url, request_id, 'turn.completed', 'turn.failed')
            assert event['type'] == 'turn.completed', event
            fragment = json.loads(calls[-1]['messages'][-1]['content'])
            assert fragment['status'] == 'available'
            assert receipt['task_id'] in fragment['content']
            assert f'"status": "{status}"' in fragment['content']
        later = (await canvas_client.get(url + '/snapshot')).json()['data']['history']
        assert len([message for message in later['messages'] if message['role'] == 'task']) == 1


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler'], indirect=True)
@pytest.mark.parametrize('with_tools,error', [(False, 'CHAT_TOOL_MODEL_REQUIRED'), (True, 'CHAT_IMAGE_MODEL_REQUIRED')])
async def test_image_command_requires_selected_models_before_admission(canvas_client, with_tools, error):
    async with canvas_client.canvas_sessions.begin() as db:
        (await db.get(Model, 'canvas-text')).capability_profile = {
            'tool_calling': {'declaration': 'supported' if with_tools else 'unsupported'}}
        (await db.get(Provider, 'canvas-provider')).api_key = 'local'
        db.add(ModelSettings(id=1, default_text_model_id='canvas-text'))
    session = await canvas_client.post('/api/v1/studio/experiment-sessions', json={'lab_type': 'chat'})
    url = '/api/v1/studio/chat/sessions/chat/' + session.json()['data']['id']
    result = await canvas_client.post(url + '/turns', json={'text': '/imagegen 雨夜', 'request_id': 'request'})
    assert result.status_code == 422 and error in result.text
    assert not (await canvas_client.get(url + '/snapshot')).json()['data']['history']['messages']


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('action', ['wait', 'submit', 'stop', 'fail', 'cancel', 'analyze'])
async def test_chat_video_uses_attached_first_frame(canvas_client, monkeypatch, action):
    import asyncio
    import base64
    from botocore.exceptions import ClientError
    from app.task_worker import TaskWorker

    async with canvas_client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).api_key = 'local'
        (await db.get(Model, 'canvas-text')).capability_profile = {
            'image_inputs': {'declaration': 'unsupported'}, 'tool_calling': {'declaration': 'supported'},
            'native_streaming': {'declaration': 'unsupported'}}
        db.add(Provider(id='video-provider', provider_key='vidu', name='Vidu', api_key='local', base_url='https://video.test'))
        await db.flush()
        video = await db.get(Model, 'canvas-video')
        video.name, video.provider_id = 'viduq2', 'video-provider'
        db.add(ModelSettings(id=1, default_text_model_id='canvas-text', default_video_model_id=video.id))
    blobs = {}
    async def upload(*, key, data, **kwargs):
        blobs[key] = data.read()
    async def download(*, key):
        return blobs[key]
    monkeypatch.setattr('app.core.storage.upload_file', upload)
    monkeypatch.setattr('app.core.storage.download_file', download)
    frame = b'rain at night'
    uploaded = await canvas_client.post('/api/v1/studio/files/upload', files={'file': ('rain.png', frame, 'image/png')})
    frame_id = uploaded.json()['data']['id']
    original = httpx.AsyncClient.send
    results = []

    async def chat(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await original(client, request, **kwargs)
        messages = json.loads(request.content)['messages']
        if action == 'analyze':
            answer = {'role': 'assistant', 'content': '无法查看图片'}
        elif messages[-1]['role'] == 'tool':
            results.append(json.loads(messages[-1]['content']))
            answer = {'role': 'assistant', 'content': '任务回执已收到'}
        else:
            assert frame_id in json.dumps(messages) and 'image_url' not in json.dumps(messages)
            answer = {'role': 'assistant', 'tool_calls': [{'id': 'shot', 'type': 'function', 'function': {
                'name': 'generate_video', 'arguments': json.dumps({'prompt': 'push in', 'seconds': 4,
                    'first_frame_id': frame_id, 'submit_only': action == 'submit'})}}]}
        return httpx.Response(200, request=request, json={'choices': [{'index': 0, 'message': answer,
                'finish_reason': 'tool_calls' if 'tool_calls' in answer else 'stop'}]})

    monkeypatch.setattr(httpx.AsyncClient, 'send', chat)
    session = await canvas_client.post('/api/v1/studio/experiment-sessions', json={'lab_type': 'chat'})
    url = '/api/v1/studio/chat/sessions/chat/' + session.json()['data']['id']
    lab_url = '/api/v1/studio/chat/sessions/lab/' + session.json()['data']['id']
    body = {'request_id': 'film', 'text': ('/videogen ' if action == 'submit' else '') + '把附件用作首帧推进4秒',
            'file_ids': [frame_id]}
    if action == 'analyze':
        response = await canvas_client.post(url + '/turns', json={**body, 'text': 'Describe the colors in my attachment'})
        assert response.status_code == 202, response.text
        event = await wait_for_chat_event(canvas_client, url, 'film', 'turn.failed')
        assert event['payload']['error_code'] == 'ASSISTANT_MODEL_INPUT_UNSUPPORTED'
        snapshot = (await canvas_client.get(url + '/snapshot')).json()['data']['history']
        assert snapshot['messages'][-1]['payload']['error_code'] == event['payload']['error_code']
        return
    sending = asyncio.create_task(canvas_client.post(url + '/turns', json=body))
    async with asyncio.timeout(8):
        while True:
            if sending.done():
                sent = sending.result()
                assert sent.is_success, sent.text
            snap = (await canvas_client.get(url + '/snapshot')).json()['data']['history']
            tasks = [m for m in snap['messages'] if m['role'] == 'task']
            if tasks:
                break
            await asyncio.sleep(.05)
    task_id = tasks[0]['task_id']
    if action == 'stop':
        await canvas_client.post(lab_url + '/turns/film/stop')
    elif action == 'cancel':
        cancel = await canvas_client.post(f'/api/v1/film/tasks/{task_id}/cancel', json={'reason': 'user_cancelled'})
        assert cancel.is_success, cancel.text
    elif action in ('wait', 'fail'):
        async def head(**_):
            raise ClientError({'Error': {'Code': 'NoSuchKey'}}, 'HeadObject')
        monkeypatch.setattr('app.core.storage.get_file_info', head)
        submissions = []
        def provider(request):
            if request.method == 'GET':
                return httpx.Response(200, json={'state': 'success', 'creations': [{'b64_json': 'dg=='}]})
            submissions.append(json.loads(request.content))
            return httpx.Response(400 if action == 'fail' else 200, json={'task_id': 'remote-video'})
        async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as http:
            worker = TaskWorker(canvas_client.canvas_sessions, client=http)
            try:
                for _ in range(2):
                    await worker.tick()
                    await asyncio.gather(*list(worker.jobs.values()))
            finally:
                worker.text_pool.shutdown(wait=True)
        post, = submissions
        assert (post['model'], post['duration']) == ('viduq2', 4)
        assert post['images'] == ['data:image/png;base64,' + base64.b64encode(frame).decode()]
    sent = await asyncio.wait_for(sending, 8)
    assert sent.is_success, sent.text
    await wait_for_chat_event(canvas_client, url, 'film', 'turn.completed', 'turn.stopped')
    if action != 'stop':
        receipt, = results
        assert receipt['status'] == {'submit': 'queued', 'wait': 'succeeded', 'fail': 'failed', 'cancel': 'cancelled'}[action]
        assert receipt['tool_call_id'] == 'shot' and receipt['model_id'] == 'canvas-video'
        if action == 'wait':
            assert receipt['artifacts'][0]['file_id']
    else:
        assert not results
