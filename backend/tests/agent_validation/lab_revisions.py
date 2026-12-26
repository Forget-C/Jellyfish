"""Q-01 合成原图，公开聊天提交修订，按实际回执和回环实收核对来源。"""

import json
from datetime import UTC, datetime

import pytest

from app.models.llm import Model
from app.models.studio_prompts_files_timeline import FileItem
from app.models.task import Task, TaskInput, TaskOutput
from app.services.studio.experiment_messages import ExperimentMessageDraft, append_experiment_messages
from tests.agent_validation.lab_safety import setup, tool
from tests.agent_validation.lab_tool_calls import read
from tests.chat_events import wait_for_chat_event
from tests.test_agent_tool_access import local_agent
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
