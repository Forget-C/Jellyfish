"""Historical revisions are observable through session, task and provider receipts."""
import asyncio
from datetime import datetime
from io import BytesIO
import json
from uuid import uuid4

import httpx
import pytest
from PIL import Image

from app.core.storage import StoredFileInfo
from app.models.llm import Model, ModelSettings, Provider
from app.models.studio_prompts_files_timeline import FileItem
from app.models.task import Task, TaskOutput
from app.services.studio.experiment_messages import ExperimentMessageDraft, append_experiment_messages
from app.services.task_service import TaskService
from tests.chat_events import read_chat_events, wait_for_chat_event
from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # pylint: disable=unused-import


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('count', [1, 2, 3])
async def test_revise_original_video_in_same_turn(canvas_client, monkeypatch, count):
    from app.task_worker import TaskWorker

    sid = (await canvas_client.post('/api/v1/studio/experiment-sessions', json={'lab_type': 'chat'})).json()['data']['id']
    url = '/api/v1/studio/chat/sessions/chat/' + sid
    lab_url = '/api/v1/studio/chat/sessions/lab/' + sid
    originals = []
    async with canvas_client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).api_key = 'local'
        (await db.get(Model, 'canvas-text')).capability_profile = {
            'tool_calling': {'declaration': 'supported'}, 'native_streaming': {'declaration': 'unsupported'}}
        db.add(Provider(id='vidu-test', provider_key='vidu', name='vidu', api_key='local', base_url='https://video.test'))
        await db.flush()
        video = await db.get(Model, 'canvas-video')
        video.name, video.provider_id = 'viduq2', 'vidu-test'
        db.add(ModelSettings(id=1, default_text_model_id='canvas-text'))
        for i in range(count):
            tid, fid = uuid4().hex, uuid4().hex
            originals.append(fid)
            db.add(FileItem(id=fid, type='video', name=f'Shot {i}', storage_key=f'files/{fid}'))
            db.add(Task(tenant_id="default", id=tid, initiator_user_id='admin', operation_source='user', kind='video_generation', status='succeeded', target_type='experiment_session',
                        target_id=sid, input_snapshot={'model_id': 'canvas-video', 'model_name': 'viduq2',
                        'execution_prompt': f'original camera move {i}', 'operation_input': {
                            'kind': 'video_generation', 'seconds': 4, 'ratio': '9:16'}}))
            await db.flush()
            db.add(TaskOutput(task_id=tid, ordinal=0, file_id=fid))
            await append_experiment_messages(db, session_id=sid, drafts=[ExperimentMessageDraft(
                role='task', task_id=tid, content='generate_video', payload={'turn_id': f'prior-{i}', 'modality': 'video'})])
    responses = []
    model_calls = []
    second_resumed, finish_second = asyncio.Event(), asyncio.Event()
    resumed, release = asyncio.Event(), asyncio.Event()
    original_send = httpx.AsyncClient.send

    async def language(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await original_send(client, request, **kwargs)
        messages = json.loads(request.content)['messages']
        model_calls.append(messages)
        if messages[-1]['role'] == 'tool':
            responses.append(json.loads(messages[-1]['content']))
            if count > 1:
                resumed.set()
                await release.wait()
            if count == 3 and len(responses) == 1:
                answer = {'role': 'assistant', 'tool_calls': [{'id': 'revision-tool-two', 'type': 'function', 'function': {
                    'name': 'revise_artifact', 'arguments': json.dumps({
                        'modality': 'video', 'changes': {'ratio': '16:9'}, 'submit_only': True})}}]}
            else:
                if count == 3:
                    second_resumed.set()
                    await finish_second.wait()
                answer = {'role': 'assistant', 'content': '已提交新版'}
        else:
            assert originals[0] in json.dumps(messages)
            answer = {'role': 'assistant', 'tool_calls': [{'id': 'revision-tool', 'type': 'function', 'function': {
                'name': 'revise_artifact', 'arguments': json.dumps({
                    'modality': 'video', 'changes': {'ratio': '16:9'}, 'submit_only': True})}}]}
        return httpx.Response(200, request=request, json={'choices': [{'index': 0, 'message': answer,
            'finish_reason': 'tool_calls' if 'tool_calls' in answer else 'stop'}]})

    monkeypatch.setattr(httpx.AsyncClient, 'send', language)
    command = {'text': '把刚才的视频改成横屏，只提交', 'request_id': 'revision'}
    first, second = await asyncio.gather(
        canvas_client.post(url + '/turns', json=command),
        canvas_client.post(url + '/turns', json=command),
    )
    assert first.status_code == second.status_code == 202, (first.text, second.text)
    assert first.json() == second.json()
    assert (await canvas_client.post(url + '/turns', json={**command, 'file_ids': ['other-file']})).status_code == 409
    if count > 1:
        await wait_for_chat_event(canvas_client, url, 'revision', 'question.asked')
        state = (await canvas_client.get(url + '/snapshot')).json()['data']['history']
        question = state['question']
        assert state['active_turn'] == 'revision'
        assert [opt['file_id'] for opt in question['options']] == originals
        calls = state['tool_calls']['revision']
        assert [(call['id'], call['state']) for call in calls] == [(question['id'], 'paused')]
        assert calls[0]['duration_ms'] >= 0

        assert not responses and len([m for m in state['messages'] if m['role'] == 'task']) == count
        endpoint = url + '/turns/revision/answer'
        invalid = await canvas_client.post(endpoint, json={'question_id': question['id'], 'file_id': 'foreign'})
        assert invalid.status_code in (409, 422)
        await asyncio.sleep(0.2)
        decision = {'question_id': question['id'], 'file_id': originals[-1]}
        try:
            response, duplicate = await asyncio.wait_for(asyncio.gather(
                canvas_client.post(endpoint, json=decision),
                canvas_client.post(endpoint, json=decision),
            ), 2)
            assert response.status_code == duplicate.status_code == 202, (response.text, duplicate.text)
            assert response.json() == duplicate.json()
            accepted = response.json()['data']
            assert set(accepted) == {'session_id', 'turn_id', 'cursor'}
            assert accepted['turn_id'] == 'revision'
            await asyncio.wait_for(resumed.wait(), 4)
            calls_after = (await canvas_client.get(url + '/snapshot')).json()['data']['history']['tool_calls']['revision']
            resolved = next(call for call in calls_after if call['id'] == question['id'])
            assert resolved['state'] == 'completed' and resolved['started_at'] == calls[0]['started_at']
            stream = await canvas_client.get(url + '/events', params={'after': accepted['cursor'], 'follow': False})
            assert 'event: question.answered' in stream.text and 'event: turn.completed' not in stream.text
            # 人工等待不得计时。恢复后的实际工作可能比等待更长，用该段的公开事件界定上限。
            events = [json.loads(line[6:]) for line in stream.text.splitlines() if line.startswith('data: ')]
            start, finish = [event for event in events if event['type'] in ('tool.started', 'tool.completed')
                             and event['payload']['tool_call_id'] == question['id']]
            assert start['type'] == 'tool.started' and finish['type'] == 'tool.completed'
            assert start['payload']['duration_ms'] == calls[0]['duration_ms']
            assert finish['payload']['duration_ms'] == resolved['duration_ms']
            interval = datetime.fromisoformat(finish['occurred_at']) - datetime.fromisoformat(start['payload']['active_since'])
            assert 0 <= resolved['duration_ms'] - calls[0]['duration_ms'] <= round(interval.total_seconds() * 1000)
            assert (await canvas_client.post(endpoint, json=decision)).json() == response.json()
        finally:
            release.set()
    if count == 3:
        first_cursor = first.json()['data']['cursor']
        assert (await read_chat_events(canvas_client, url, after=first_cursor))[0]['type'] == 'turn.accepted'
        next_question = await wait_for_chat_event(
            canvas_client, url, 'revision', 'question.asked', after=accepted['cursor'],
        )
        second_decision = {'question_id': 'revision-tool-two', 'file_id': originals[0]}
        assert next_question['detail']['id'] == second_decision['question_id']
        assert (await canvas_client.post(endpoint, json=decision)).json() == response.json()
        first_task_id = responses[0]['task_id']
        async with canvas_client.canvas_sessions.begin() as db:
            assert await TaskService(db).claim(first_task_id, worker_id='resume-test')
        state = (await canvas_client.get(url + '/snapshot')).json()['data']['history']
        assert next(message['media_receipt']['status'] for message in state['messages']
                    if (message.get('media_receipt') or {}).get('task_id') == first_task_id) == 'running'
        try:
            answer_two = await canvas_client.post(endpoint, json=second_decision)
            assert answer_two.status_code == 202
            cursor = answer_two.json()['data']['cursor']
            for cursor_before, item in ((accepted['cursor'], decision), (cursor, second_decision)):
                event = (await read_chat_events(canvas_client, url, after=cursor_before))[0]
                assert event['type'] == 'question.answered' and event['detail'] == item
            await asyncio.wait_for(second_resumed.wait(), 4)
            stopped = await canvas_client.post(lab_url + '/turns/revision/stop')
            assert stopped.status_code == 200
            assert stopped.json()['data']['active_turn'] is None
            for path, body, saved in (('/turns', command, first), ('/turns/revision/answer', decision, response),
                                      ('/turns/revision/answer', second_decision, answer_two)):
                assert (await canvas_client.post(url + path, json=body)).json() == saved.json()
            assert (await canvas_client.post(endpoint, json={**second_decision, 'file_id': originals[1]})).status_code == 409
            assert len(model_calls) == 3
            assert len(responses) == 2
            replayed = next(message for message in model_calls[-1] if
                            message['role'] == 'tool' and message['tool_call_id'] == 'revision-tool')
            assert json.loads(replayed['content']) == responses[0]
            assert responses[0]['status'] == 'queued'
            assert len([message for message in stopped.json()['data']['messages'] if message['role'] == 'task']) == count + 2
        finally:
            finish_second.set()
        return
    await wait_for_chat_event(canvas_client, url, 'revision', 'turn.completed')
    assert (await canvas_client.post(url + '/turns', json=command)).json() == first.json()
    if count > 1:
        assert (await canvas_client.post(endpoint, json=decision)).json() == response.json()
        assert (await canvas_client.post(endpoint, json={**decision, 'file_id': originals[0]})).status_code == 409
    receipt, = responses
    assert receipt['model_id'] == 'canvas-video' and receipt['parameters']['ratio'] == '16:9'
    assert receipt['parameters']['seconds'] == 4 and receipt['source_file_id'] == originals[-1]
    from botocore.exceptions import ClientError

    async def no_prior_object(**_):
        raise ClientError({'Error': {'Code': 'NoSuchKey'}}, 'HeadObject')
    async def upload(**_):
        return None
    monkeypatch.setattr('app.core.storage.get_file_info', no_prior_object)
    monkeypatch.setattr('app.core.storage.upload_file', upload)
    submissions = []
    def video_api(request):
        if request.method == 'GET':
            return httpx.Response(200, json={'state': 'success', 'creations': [{'b64_json': 'dg=='}]})
        submissions.append(json.loads(request.content))
        return httpx.Response(200, json={'task_id': 'new-video'})
    async with httpx.AsyncClient(transport=httpx.MockTransport(video_api)) as http:
        worker = TaskWorker(canvas_client.canvas_sessions, client=http)
        try:
            for _ in range(2):
                await worker.tick()
                await asyncio.gather(*list(worker.jobs.values()))
        finally:
            worker.text_pool.shutdown(wait=True)
    new, = submissions
    assert new['prompt'] == f'original camera move {count - 1}' and new['duration'] == 4
    assert new['aspect_ratio'] == '16:9' and new['model'] == 'viduq2'
    history = (await canvas_client.get(url + '/snapshot')).json()['data']['history']['messages']
    task_rows = [m for m in history if m['role'] == 'task']
    assert [m['media_receipt']['artifacts'][0]['file_id'] for m in task_rows[:-1]] == originals
    assert task_rows[-1]['payload']['source_file_id'] == originals[-1]
    assert task_rows[-1]['media_receipt']['artifacts'][0]['file_id'] not in originals


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_historical_video_analysis_checks_main_model_capability(canvas_client, monkeypatch):
    sid = (await canvas_client.post('/api/v1/studio/experiment-sessions', json={'lab_type': 'chat'})).json()['data']['id']
    file_id, task_id = uuid4().hex, uuid4().hex
    async with canvas_client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).api_key = 'local'
        (await db.get(Model, 'canvas-text')).capability_profile = {
            'tool_calling': {'declaration': 'supported'}, 'video_inputs': {'declaration': 'unsupported'},
            'native_streaming': {'declaration': 'unsupported'}}
        db.add(ModelSettings(id=1, default_text_model_id='canvas-text'))
        db.add(FileItem(id=file_id, type='video', name='Shot', storage_key=f'files/{file_id}'))
        db.add(Task(tenant_id="default", id=task_id, initiator_user_id='admin', operation_source='user', kind='video_generation', status='succeeded', target_type='experiment_session',
                    target_id=sid, input_snapshot={'operation_input': {'kind': 'video_generation', 'ratio': '9:16'}}))
        await db.flush()
        db.add(TaskOutput(task_id=task_id, ordinal=0, file_id=file_id))
        await append_experiment_messages(db, session_id=sid, drafts=[ExperimentMessageDraft(role='task',
            task_id=task_id, content='generate_video', payload={'turn_id': 'prior', 'modality': 'video'})])
    original = httpx.AsyncClient.send
    async def language(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await original(client, request, **kwargs)
        call = {'id': 'look', 'type': 'function', 'function': {'name': 'inspect_artifact',
                'arguments': json.dumps({'file_id': file_id, 'question': '判断镜头是否抖动'})}}
        return httpx.Response(200, request=request, json={'choices': [{'index': 0,
            'message': {'role': 'assistant', 'tool_calls': [call]}, 'finish_reason': 'tool_calls'}]})
    monkeypatch.setattr(httpx.AsyncClient, 'send', language)
    result = await canvas_client.post(f'/api/v1/studio/chat/sessions/chat/{sid}/turns',
                                      json={'request_id': 'look', 'text': '分析刚才视频的运镜'})
    assert result.status_code == 202
    await wait_for_chat_event(canvas_client, f'/api/v1/studio/chat/sessions/chat/{sid}', 'look', 'turn.failed')


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize(('large', 'recover'), [(False, False), (True, False), (True, True)])
async def test_lab_model_receives_original_or_bounded_analysis(canvas_client, monkeypatch, large, recover):
    sid = (await canvas_client.post('/api/v1/studio/experiment-sessions', json={'lab_type': 'chat'})).json()['data']['id']
    url = f'/api/v1/studio/chat/sessions/chat/{sid}'
    file_id, task_id = uuid4().hex, uuid4().hex
    async with canvas_client.canvas_sessions.begin() as db:
        (await db.get(Provider, 'canvas-provider')).api_key = 'local'
        (await db.get(Model, 'canvas-text')).capability_profile = {
            'tool_calling': True, 'image_inputs': True, 'native_streaming': False, 'max_input_tokens': 4096,
        }
        db.add(ModelSettings(id=1, default_text_model_id='canvas-text'))
        db.add(FileItem(id=file_id, type='image', name='参考图', storage_key=f'files/{file_id}'))
        db.add(Task(tenant_id="default", id=task_id, initiator_user_id='admin', operation_source='user', kind='image_generation', status='succeeded', target_type='experiment_session',
                    target_id=sid, input_snapshot={'operation_input': {'kind': 'image_generation'}}))
        await db.flush()
        db.add(TaskOutput(task_id=task_id, ordinal=0, file_id=file_id))
        await append_experiment_messages(db, session_id=sid, drafts=[ExperimentMessageDraft(role='task',
            task_id=task_id, content='generate_image', payload={'turn_id': 'prior', 'modality': 'image'})])

    with BytesIO() as buffer:
        Image.new('RGB', (2, 2), color='red').save(buffer, format='PNG')
        image_bytes = buffer.getvalue()

    async def info(*, key):
        return StoredFileInfo(key=key, url=f'https://example.test/{key}', content_type='image/png', size=len(image_bytes))

    async def download(**_):
        return image_bytes

    monkeypatch.setattr('app.core.storage.get_file_info', info)
    monkeypatch.setattr('app.core.storage.download_file', download)
    original = httpx.AsyncClient.send
    analysis = '红色画面。' + ('分析细节。' * 20000 + '最后一条精确观察。' if large else '')
    last_observation = '最后一条精确观察。'
    result_messages = []
    inspections = []
    from tests.lab_interruption import interrupt_next_request

    resume = interrupt_next_request(canvas_client, 2) if recover else None

    async def language(client, request, **kwargs):
        if request.url.host != 'example.test':
            return await original(client, request, **kwargs)
        body = json.loads(request.content)
        if not body.get('tools'):
            inspections.append(request)
            answer = {'role': 'assistant', 'content': analysis}
        elif body['messages'][-1]['role'] == 'tool':
            result_messages.append(body['messages'][-1])
            answer = {'role': 'assistant', 'content': '读图结束'}
        elif body['messages'][-1]['content'] == '取回精确观察的原文':
            answer = {'role': 'assistant', 'tool_calls': [{'id': 'read-detail', 'type': 'function', 'function': {
                'name': 'read_tool_result', 'arguments': json.dumps({
                    'turn_id': 'look', 'tool_call_id': 'inspect', 'offset': len(analysis) - len(last_observation),
                }),
            }}]}
        elif body['messages'][-1]['content'] in ('查找这个旧文件的观察', '列出最近结果'):
            arguments = {'file_id': file_id} if body['messages'][-1]['content'] == '查找这个旧文件的观察' else {}
            answer = {'role': 'assistant', 'tool_calls': [{'id': 'list-results', 'type': 'function', 'function': {
                'name': 'read_tool_result', 'arguments': json.dumps(arguments),
            }}]}
        else:
            answer = {'role': 'assistant', 'tool_calls': [{'id': 'inspect', 'type': 'function', 'function': {
                'name': 'inspect_artifact', 'arguments': json.dumps({'file_id': file_id, 'question': '找出画面特征'}),
            }}]}
        return httpx.Response(200, request=request, json={'choices': [{'index': 0, 'message': answer,
            'finish_reason': 'tool_calls' if 'tool_calls' in answer else 'stop'}]})

    monkeypatch.setattr(httpx.AsyncClient, 'send', language)
    accepted = await canvas_client.post(url + '/turns', json={'request_id': 'look', 'text': '分析参考图'})
    assert accepted.status_code == 202, accepted.text
    if recover:
        from tests.test_lab_stream_execution import take_over

        await resume()
        assert not result_messages and len(inspections) == 1
        from app.services.chat.artifact_revisions import user_turn
        async with canvas_client.canvas_sessions() as db:
            turn = await user_turn(db, sid, 'look')
            before = turn.payload['_chat_tool_results']['inspect']['content']
        await take_over(canvas_client, monkeypatch)
    event = await wait_for_chat_event(canvas_client, url, 'look', 'turn.completed', 'turn.failed')
    assert len(result_messages) == len(inspections) == 1
    assert event['type'] == 'turn.completed', event
    result = result_messages[0]
    assert result['tool_call_id'] == 'inspect'
    if recover:
        assert result['content'] == before
    if large:
        summary = json.loads(result['content'])
        assert summary['status'] == 'succeeded'
        assert summary['result_reference'] == {'turn_id': 'look', 'tool_call_id': 'inspect'}
        assert summary['file_id'] == file_id
        assert '红色画面' in summary['excerpt']
        assert len(result['content']) < 1200
    else:
        assert result['content'] == analysis
    snapshot = await canvas_client.get(url + '/snapshot')
    assert '最后一条精确观察' not in snapshot.text
    if large:
        accepted = await canvas_client.post(url + '/turns', json={'request_id': 'read', 'text': '取回精确观察的原文'})
        assert accepted.status_code == 202, accepted.text
        event = await wait_for_chat_event(canvas_client, url, 'read', 'turn.completed', 'turn.failed')
        assert event['type'] == 'turn.completed', event
        reread = json.loads(result_messages[-1]['content'])
        assert reread['content'] == last_observation
        assert reread['next_offset'] is None
        assert len(inspections) == 1

        if not recover:
            async with canvas_client.canvas_sessions.begin() as db:
                await append_experiment_messages(db, session_id=sid, drafts=[
                    ExperimentMessageDraft(role=role, content='其他讨论', payload={'turn_id': f'history-{index}'},
                                           status='completed' if role == 'assistant' else None)
                    for index in range(17) for role in ('user', 'assistant')
                ])
            for request_id, prompt, results in (
                ('filter-references', '查找这个旧文件的观察', [{'turn_id': 'look', 'tool_call_id': 'inspect',
                                                          'tool': 'inspect_artifact', 'file_id': file_id}]),
                ('recent-references', '列出最近结果', []),
            ):
                accepted = await canvas_client.post(url + '/turns', json={'request_id': request_id, 'text': prompt})
                assert accepted.status_code == 202, accepted.text
                event = await wait_for_chat_event(canvas_client, url, request_id, 'turn.completed', 'turn.failed')
                assert event['type'] == 'turn.completed', event
                assert json.loads(result_messages[-1]['content']) == {'results': results, 'next_offset': None}

        other = (await canvas_client.post('/api/v1/studio/experiment-sessions', json={'lab_type': 'chat'})).json()['data']['id']
        other_url = f'/api/v1/studio/chat/sessions/chat/{other}'
        accepted = await canvas_client.post(other_url + '/turns', json={'request_id': 'read', 'text': '取回精确观察的原文'})
        assert accepted.status_code == 202, accepted.text
        event = await wait_for_chat_event(canvas_client, other_url, 'read', 'turn.completed', 'turn.failed')
        assert event['type'] == 'turn.completed', event
        assert json.loads(result_messages[-1]['content'])['status'] == 'unavailable'
