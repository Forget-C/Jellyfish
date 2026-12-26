"""Q-01 合成原图，公开聊天提交修订，按实际回执和回环实收核对来源。"""

import asyncio
import json
from datetime import UTC, datetime
from threading import Event

import pytest
from sqlalchemy.orm.attributes import flag_modified

from app.models.llm import Model
from app.models.studio_prompts_files_timeline import FileItem
from app.models.task import Task, TaskInput, TaskOutput
from app.services.chat.artifact_revisions import user_turn
from app.services.studio.experiment_messages import ExperimentMessageDraft, append_experiment_messages
from tests.agent_validation.lab_safety import setup, tool
from tests.agent_validation.lab_tool_calls import read
from tests.chat_events import read_chat_events, wait_for_chat_event
from tests.lab_interruption import interrupt_next_request
from tests.test_agent_tool_access import local_agent
from tests.test_lab_stream_execution import take_over
from tests.test_lab_chat_compaction_api import canvas_client, canvas_file_store, lab


async def _original(client, session, endpoint, case):
    await setup(client, endpoint)
    async with client.canvas_sessions.begin() as db:
        image = await db.get(Model, 'canvas-image')
        frozen = dict(runtime_model_id=image.id, model_name=image.name, provider_id=image.provider_id,
                      provider_key='openai', base_url=endpoint, capability_profile=image.capability_profile)
        if case == 'route':
            frozen['base_url'] = endpoint + '/old'
        if case == 'model':
            frozen['model_name'] = 'prior-model'
        db.add(FileItem(id='original', type='image', name='原图', storage_key='files/original'))
        db.add(Task(tenant_id='default', id='prior', initiator_user_id='admin', operation_source='user',
                    kind='image_generation', status='succeeded', target_type='experiment_session',
                    target_id=session, input_snapshot={'model_id': image.id, 'model_name': image.name,
                    'media_layout': {'kind': 'image'}, 'execution_config': frozen, 'execution_prompt': 'rain',
                    'operation_input': {'kind': 'image_generation', 'count': 2}}))
        if case == 'missing':
            db.add(FileItem(id='ref', type='image', name='参考', storage_key='files/ref', deleted_at=datetime.now(UTC)))
        await db.flush()
        if case == 'missing':
            db.add(TaskInput(task_id='prior', ordinal=0, file_id='ref', role_path='references'))
        db.add(TaskOutput(task_id='prior', ordinal=1, file_id='original'))
        await append_experiment_messages(db, session_id=session, drafts=[ExperimentMessageDraft(
            role='task', task_id='prior', content='generate_image', payload={'turn_id': 'old', 'modality': 'image'})])


async def _choices(client, session, endpoint):
    await _original(client, session, endpoint, 'valid')
    async with client.canvas_sessions.begin() as db:
        db.add(FileItem(id='second', type='image', name='图二', storage_key='files/second'))
        await db.flush()
        db.add(TaskOutput(task_id='prior', ordinal=0, file_id='second'))


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('case', ['valid', 'extra', 'route', 'model', 'missing', 'invalid'])
async def test_revision_keeps_original_source(lab, local_agent, case):
    client, url = lab
    _, receipts, cases, endpoint = local_agent
    await _original(client, url.rsplit('/', 1)[1], endpoint, case)
    arguments = dict(modality='image', source_file_id='original', changes={'count': 1}, submit_only=True)
    if case == 'invalid':
        arguments['changes'] = {'kind': 'video_generation'}
    if case == 'extra':
        arguments['model_id'] = 'other'
    cases.extend([(tool('revise_artifact', **arguments), 'tool_calls'), ('收到', 'stop')])
    body = {'request_id': 'revise', 'text': '原图只改为一张，只提交'}
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    end = await wait_for_chat_event(client, url, 'revise', 'turn.completed', 'turn.failed', 'question.asked')
    history = (await client.get(url + '/snapshot')).json()['data']['history']
    tasks = [m for m in history['messages'] if m['role'] == 'task']
    if case != 'valid':
        assert len(tasks) == 1 and len(receipts) == 1
        assert end['type'] == 'turn.failed'
        return
    assert end['type'] == 'turn.completed', history
    assert len(tasks) == 2
    sent = json.loads(receipts[-1]['request']['messages'][-1]['content'])
    assert (sent['source_task_id'], sent['source_file_id'], sent['source_ordinal']) == ('prior', 'original', 1)
    assert sent['parameters']['count'] == 1

    cases.extend([(read('revisions', file_id='original'), 'tool_calls'), ('已核实', 'stop')])
    body = {'request_id': 'index', 'text': '查原图的修订回执'}
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    await wait_for_chat_event(client, url, 'index', 'turn.completed')
    index = json.loads(receipts[-1]['request']['messages'][-1]['content'])
    assert index['results'] == [{'tool_call_id': 'rain-one', 'tool': 'revise_artifact', 'turn_id': 'revise',
                                 'task_id': sent['task_id'], 'file_id': 'original'}]


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
async def test_revision_ambiguous_file_cannot_identify_an_output(lab, local_agent):
    """Answering by file ID cannot select between two ordinals sharing that ID."""
    client, url = lab
    _, receipts, cases, endpoint = local_agent
    await _original(client, url.rsplit('/', 1)[1], endpoint, 'valid')
    async with client.canvas_sessions.begin() as db:
        db.add(TaskOutput(task_id='prior', ordinal=0, file_id='original'))
    cases.append((tool('revise_artifact', modality='image', changes={'count': 1}), 'tool_calls'))
    body = {'request_id': 'revision', 'text': '把之前的图片改为只出一张'}
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    end = await wait_for_chat_event(client, url, 'revision', 'question.asked', 'turn.failed', 'turn.completed')
    assert end['type'] == 'turn.failed'
    history = (await client.get(url + '/snapshot')).json()['data']['history']
    assert not history['question'] and len(receipts) == 1
    assert [m['task_id'] for m in history['messages'] if m['role'] == 'task'] == ['prior']


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('case', ['wait', 'exhausted', 'invalid', 'bad_count', 'no_video'])
async def test_revision_only_waits_for_resumable_choices(lab, local_agent, case):
    client, url = lab
    _, receipts, cases, endpoint = local_agent
    session = url.rsplit('/', 1)[1]
    await _choices(client, session, endpoint)

    started, release = Event(), Event()

    def decide(_request):
        started.set()
        assert release.wait(8)
        if case == 'no_video':
            return tool('revise_artifact', modality='video', changes={'seconds': 4})
        changes = {'kind': 'image_generation'} if case == 'invalid' else {'count': 0 if case == 'bad_count' else 1}
        return tool('revise_artifact', modality='image', changes=changes)

    cases.append((decide, 'tool_calls'))
    body = {'request_id': 'revision', 'text': '之前图片只出一张'}
    first = await client.post(url + '/turns', json=body)
    assert first.status_code == 202
    try:
        assert await asyncio.to_thread(started.wait, 5)
        if case == 'exhausted':
            async with client.canvas_sessions.begin() as db:
                user = await user_turn(db, session, 'revision')
                state = user.payload['_execution_progress']
                layer = state['layers']['operation']
                layer['limits']['tools'] = 0
                flag_modified(user, 'payload')
    finally:
        release.set()
    end = await wait_for_chat_event(client, url, 'revision', 'question.asked', 'turn.failed', 'turn.completed')
    assert end['type'] == ('question.asked' if case == 'wait' else 'turn.failed')
    history = (await client.get(url + '/snapshot')).json()['data']['history']
    assert [m['task_id'] for m in history['messages'] if m['role'] == 'task'] == ['prior']
    if case == 'no_video':
        assert history['messages'][-1]['payload']['error_code'] == 'CHAT_ARTIFACT_UNAVAILABLE'
    if case == 'wait':
        question = history['question']
        assert question == end['detail'] and question['id'] == 'rain-one'
        assert [(o['task_id'], o['file_id'], o['ordinal']) for o in question['options']] == [
            ('prior', 'second', 0), ('prior', 'original', 1)]
        call, = history['tool_calls']['revision']
        assert call['state'] == 'paused' and call['id'] == question['id']
        assert (await client.post(url + '/turns', json=body)).json() == first.json()
        again = (await client.get(url + '/snapshot')).json()['data']['history']
        assert again['question'] == question and again['tool_calls'] == history['tool_calls']
        assert not await read_chat_events(client, url, after=end['cursor'])
    assert len(receipts) == 1


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('case', ['withdrawn', 'moved', 'removed', 'replay', 'stopped', 'capability'])
async def test_revision_answer_requires_original_visible_output(lab, local_agent, case):
    client, url = lab
    _, receipts, cases, endpoint = local_agent
    session = url.rsplit('/', 1)[1]
    await _choices(client, session, endpoint)
    cases.extend([(tool('revise_artifact', modality='image', changes={'count': 1}, submit_only=True), 'tool_calls'),
                  ('已提交', 'stop')])
    body = {'request_id': 'revision', 'text': '之前图片只出一张'}
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    asked = await wait_for_chat_event(client, url, 'revision', 'question.asked')
    answer = {'question_id': asked['detail']['id'], 'file_id': 'original'}
    path = url + '/turns/revision/answer'
    if case == 'stopped':
        assert (await client.post(path, json=answer, headers={'X-Conversation-Generation': '1'})).status_code == 409
        assert (await client.post(path, json={**answer, 'question_id': 'expired'})).status_code == 409
        stopped = await client.post(url.replace('/sessions/chat/', '/sessions/lab/') + '/turns/revision/stop')
        assert stopped.status_code == 200
        assert (await client.post(path, json=answer)).status_code == 409
        events = await read_chat_events(client, url, after=asked['cursor'])
        assert 'question.answered' not in [event['type'] for event in events]
        assert len(receipts) == 1
        return
    if case == 'replay':
        async def activity():
            async with client.canvas_sessions() as reader:
                return (await user_turn(reader, session, 'revision')).payload['_execution_progress']
        paused = await activity()
        await asyncio.sleep(.3)
        assert (await client.get(url + '/snapshot')).json()['data']['history']['question'] == asked['detail']
        assert await activity() == paused
        first = await client.post(path, json=answer)
        assert first.status_code == 202
        await wait_for_chat_event(client, url, 'revision', 'turn.completed')
        complete = await activity()
        from app.services.chat.lab_findings import read_findings
        async with client.canvas_sessions() as reader:
            row = await user_turn(reader, session, 'revision')
            facts = list(read_findings(complete, row.payload))
        assert {(f.kind, f.meaning) for f in facts if f.problem.location == answer['question_id']} == {
            ('effective_decision', 'answer:original'), ('resolved', '')}
        assert not complete['layers']['operation']['settled'].get('corrections')
        assert complete['active_ms'] > paused['active_ms'] > 0
        assert complete['active_through_ms'] - paused['active_through_ms'] >= (
            complete['active_ms'] - paused['active_ms'] + 290)
        print('answer', paused['active_ms'], complete['active_ms'])
        assert (await client.post(path, json=answer)).json() == first.json()
        assert await activity() == complete
        assert (await client.post(path, json={**answer, 'file_id': 'second'})).status_code == 409
    async with client.canvas_sessions.begin() as db:
        if case == 'capability':
            (await db.get(Model, 'lab-text')).capability_profile = {'tool_calling': False}
        elif case == 'moved':
            await db.delete(await db.get(TaskOutput, ('prior', 1)))
            db.add(TaskOutput(task_id='prior', ordinal=3, file_id='original'))
        elif case == 'removed':
            (await db.get(Task, 'prior')).target_removed = True
        else:
            (await db.get(FileItem, 'original')).delete_requested_at = datetime.now(UTC)
    expected = 409 if case == 'capability' else 422
    assert (await client.post(path, json=answer)).status_code == expected
    events = await read_chat_events(client, url, after=asked['cursor'])
    assert sum(event['type'] == 'question.answered' for event in events) == int(case == 'replay')
    state = (await client.get(url + '/snapshot')).json()['data']['history']
    assert len([m for m in state['messages'] if m['role'] == 'task']) == len(receipts) == (2 if case == 'replay' else 1)


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler-file'], indirect=True)
@pytest.mark.parametrize('case', ['resume', 'takeover', 'delivery', 'seconds', 'tools'])
async def test_resume_revision_preserves_verified_read_and_limits(lab, local_agent, case, monkeypatch):
    client, url = lab
    _, receipts, cases, endpoint = local_agent
    session = url.rsplit('/', 1)[1]
    await _choices(client, session, endpoint)
    cases.extend([(read('list'), 'tool_calls'),
                  (tool('revise_artifact', modality='image', changes={'count': 1}, submit_only=True), 'tool_calls'),
                  ('已提交', 'stop')])
    interrupted = interrupt_next_request(client, 2) if case == 'takeover' else None
    body = {'request_id': 'revision', 'text': '先查索引，再选择之前图片只出一张'}
    assert (await client.post(url + '/turns', json=body)).status_code == 202
    asked = await wait_for_chat_event(client, url, 'revision', 'question.asked')
    assert len(receipts) == 2
    async with client.canvas_sessions.begin() as db:
        user = await user_turn(db, session, 'revision')
        progress = user.payload['_execution_progress']
        prior = user.payload['_chat_tool_results']['list']
        delivered = receipts[-1]['request']['messages'][-1]
        assert prior['content'] == delivered['content']
        layer = progress['layers']['operation']
        assert layer['settled']['tools'] == 1 and layer['settled']['requests'] == 2
        if case == 'delivery':
            # 首次请求尚未产生索引，不能作为该工具结果已送达的证据。
            prior['delivered_by'] = next(k for k, v in progress['requests'].items() if v.get('step_index') == 0)
        elif case in ('tools', 'seconds'):
            layer['limits'][case] = layer['settled'].get(case, 0)
        if case in ('tools', 'seconds', 'delivery'):
            flag_modified(user, 'payload')
    answer = {'question_id': asked['detail']['id'], 'file_id': 'original'}
    path = url + '/turns/revision/answer'
    first = await client.post(path, json=answer)
    assert first.status_code == 202
    if interrupted:
        await interrupted()
        assert (await client.post(path, json=answer)).json() == first.json()
        active = (await client.get(url + '/snapshot')).json()['data']['history']
        accepted, = [m['task_id'] for m in active['messages'] if m['role'] == 'task' and m['task_id'] != 'prior']
        assert (await client.post('/api/v1/film/tasks/' + accepted + '/cancel', json={})).is_success
        await take_over(client, monkeypatch)
    end = await wait_for_chat_event(client, url, 'revision', 'turn.failed', 'turn.completed')
    assert (await client.post(path, json=answer)).json() == first.json()
    history = (await client.get(url + '/snapshot')).json()['data']['history']
    tasks = [m for m in history['messages'] if m['role'] == 'task']
    assert tasks[0]['task_id'] == 'prior'
    if case == 'delivery':
        assert end['payload']['error_code'] == 'LAB_CHECKPOINT_CONFLICT'
    if case not in ('resume', 'takeover'):
        assert end['type'] == 'turn.failed' and len(tasks) == 1 and len(receipts) == 2
        return
    assert end['type'] == 'turn.completed' and len(tasks) == 2 and len(receipts) == 3
    assert [m for m in receipts[-1]['request']['messages'] if m.get('tool_call_id') == 'list'] == [delivered]
    result = json.loads(receipts[-1]['request']['messages'][-1]['content'])
    assert result['task_id'] == tasks[-1]['task_id'] and result['source_file_id'] == 'original'
    if interrupted:
        assert result['task_id'] == accepted and result['status'] == 'queued' and tasks[-1]['status'] == 'cancelled'
    async with client.canvas_sessions() as db:
        row = await user_turn(db, session, 'revision')
        settled = row.payload['_execution_progress']['layers']['operation']['settled']
        assert settled['tools'] == 2 and settled['requests'] == 3
        assert row.payload['_chat_tool_results']['list'] == prior
