"""Real HTTP, database, submitter and Worker at the agreed execution seam."""
from tests.canvas_prompt_fixtures import bind_document_prompts
from tests.canvas_urls import append_canvas_path, canvas_url, seed_scene_canvas, canvas_params
import asyncio
import base64
import json
from types import SimpleNamespace
import httpx
import pytest
import pytest_asyncio
from fastapi import FastAPI
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from app.core.db import Base
from app.dependencies import get_db
from app.models.llm import Model, Provider
from app.models.studio import Project
from app.task_worker import TaskWorker


@pytest_asyncio.fixture
async def runtime(tmp_path, request, monkeypatch):
    from app.api.v1.routes.studio.generation_canvases import router
    from app.bootstrap import bootstrap_all_registries
    bootstrap_all_registries()
    from uuid import uuid4
    mode = getattr(request, 'param', None)
    mysql = mode in ('mysql', 'mysql-first-run')
    independent = mode in ('independent', 'mysql-first-run')
    suffix = uuid4().hex[:12]
    project_id, provider_id, model_id = ('p-' + suffix, 'provider-' + suffix, 'model-' + suffix)
    if mysql:
        from tests.services.test_task_mysql import isolated_database_url
        engine = create_async_engine(isolated_database_url(), isolation_level='READ COMMITTED')
        if mode == 'mysql-first-run':
            # 固定隔离库的会话时钟，让画布和首次受理稳定落在同一秒。
            from datetime import datetime, UTC
            from time import time
            from sqlalchemy import event

            instant = int(time()) + 0.25

            class TaskClock(datetime):
                @classmethod
                def now(cls, tz=UTC):
                    return datetime.fromtimestamp(instant + 0.1, tz)

            monkeypatch.setattr('app.models.task.datetime', TaskClock)

            @event.listens_for(engine.sync_engine, 'connect')
            def fix_time(connection, _):
                cursor = connection.cursor()
                cursor.execute(f'SET timestamp = {instant}')
                cursor.close()
    else:
        engine = create_async_engine(f'sqlite+aiosqlite:///{tmp_path}/runs.db')
        async with engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    async with sessions.begin() as db:
        db.add(Project(tenant_id='default', id=project_id, name='project', style='真人都市'))
        db.add(Provider(tenant_id='default', id=provider_id, provider_key='openai', name=provider_id, api_key='private-secret', base_url='https://frozen.test/v1'))
        await db.flush()
        db.add(Model(id=model_id, name='frozen-model', category='text', provider_id=provider_id, params={'temperature': 0.3, 'default_headers': {'Authorization': 'Bearer model-private-secret'}}))
    real_app = getattr(request, 'param', None) == 'app-handler'
    if real_app:
        from app.main import app
    else:
        app = FastAPI()
        from app.api.v1.routes.film.task_status import router as task_router
        from app.api.v1.routes.studio.chat_sessions import router as chat_sessions_router
        from app.api.v1.routes.studio.session_transport import router as session_transport_router
        from tests.chat_events import CHAT_SESSIONS
        app.include_router(router, prefix='/canvases')
        app.include_router(task_router, prefix='/api/v1/film')
        app.include_router(chat_sessions_router, prefix=CHAT_SESSIONS)
        app.include_router(session_transport_router, prefix=CHAT_SESSIONS)
        from app.api.v1.routes.studio.projects import router as projects_router
        app.include_router(projects_router, prefix='/projects')
    async def database():
        async with sessions() as db:
            try:
                yield db
                await db.commit()
            except Exception:
                await db.rollback()
                raise
    previous_overrides = dict(app.dependency_overrides)
    app.dependency_overrides[get_db] = database
    prefix = '/api/v1/studio/generation-canvases' if real_app else '/canvases'
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://test') as client:
        from tests.support.tenant import business_sessions
        client.canvas_sessions = await business_sessions(engine)
        if independent:
            canvas = (await client.post(prefix, json={'name': 'run'})).json()['data']
            url = append_canvas_path(prefix, f"/{canvas['id']}")
        else:
            canvas = (await seed_scene_canvas(client, append_canvas_path(prefix, f'/{project_id}'), json={'name': 'run'})).json()['data']
            url = canvas_url(append_canvas_path(prefix, f"/{project_id}/{canvas['id']}"))
        document = canvas['document']
        document['cards'] = [{'id': 'm', 'type': 'model.text', 'model_id': model_id,
                              'prompt': {'segments': [{'id': 'body', 'kind': 'text', 'text': 'Frozen prompt'}]}}]
        assert (await client.put(url, json={'request_id': 'save', 'expected_revision': 0, 'document': document})).status_code == 200
        yield SimpleNamespace(client=client, app=app, sessions=client.canvas_sessions, maintenance=sessions, url=url, document=document, canvas_id=canvas['id'], project_id=project_id, provider_id=provider_id, model_id=model_id)
    app.dependency_overrides.clear()
    app.dependency_overrides.update(previous_overrides)
    if mysql:
        from sqlalchemy import delete
        from app.models.generation_canvas import CanvasSaveReceipt, GenerationCanvas
        from app.services.generation_canvas.runtime import delete_runtime
        async with sessions.begin() as db:
            await delete_runtime(db, canvas['id'])
            await db.execute(delete(CanvasSaveReceipt).where(CanvasSaveReceipt.canvas_id == canvas['id']))
            await db.execute(delete(GenerationCanvas).where(GenerationCanvas.id == canvas['id']))
            from app.models.task import Task
            if independent:
                await db.execute(delete(Task).where(Task.provider_id == provider_id))
            else:
                await db.execute(delete(Task).where(Task.project_id == project_id))
            await db.execute(delete(Model).where(Model.id == model_id))
            await db.execute(delete(Provider).where(Provider.id == provider_id))
            await db.execute(delete(Project).where(Project.id == project_id))
    await engine.dispose()


async def accept(runtime, request_id='run'):
    preview = await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'm'})
    assert preview.status_code == 200, preview.text
    body = preview.json()['data']
    assert body['can_run'], body
    response = await runtime.client.post(runtime.url + '/runs', json={'request_id': request_id, 'preview_token': body['preview_token']})
    assert response.status_code == 200, response.text
    return response.json()['data'], body


@pytest.mark.asyncio
@pytest.mark.parametrize(('declaration', 'message'), [
    ({'text_inputs': False}, '当前模型不支持文本输入'),
    ({'text_outputs': False}, '当前模型不支持文本输出'),
    ({'native_streaming': False, 'non_streaming': False}, '当前模型没有可用的文本响应方式'),
])
async def test_text_model_precheck_explains_unavailable_capability(runtime, declaration, message):
    async with runtime.sessions.begin() as db:
        model = await db.get(Model, runtime.model_id)
        model.capability_profile = declaration

    response = await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'm'})
    assert response.status_code == 200, response.text
    precheck = response.json()['data']
    assert not precheck['can_run'] and precheck['preview_token'] is None
    assert any(diagnostic['message'] == message and diagnostic['target']['path'] == ['model_id']
               for diagnostic in precheck['diagnostics'])


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['app-handler'], indirect=True)
async def test_stale_text_response_requires_new_preview_and_preserves_saved_input(runtime):
    before = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'm'})).json()['data']
    assert before['can_run']
    changed = await runtime.client.patch(f'/api/v1/llm/models/{runtime.model_id}', json={
        'capability_profile': {'native_streaming': False},
    })
    assert changed.status_code == 200, changed.text

    response = await runtime.client.post(runtime.url + '/runs', json={
        'request_id': 'outdated-text', 'preview_token': before['preview_token'],
    })
    assert response.status_code == 409, response.text
    issue = response.json()['data']
    assert issue['code'] == 'PREVIEW_STALE'
    assert issue['target'] == {'card_id': 'm', 'path': ['model_id'], 'capability': 'text_response'}
    assert issue['message'] == '当前文本响应能力已变，请重新预检'
    assert not (await runtime.client.get(runtime.url + '/runtime')).json()['data']['runs']

    accepted, fresh = await accept(runtime, 'fresh-text')
    assert accepted['run_id']
    assert fresh['revision'] == before['revision']
    assert fresh['input']['text'] == before['input']['text'] == 'Frozen prompt'


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['app-handler'], indirect=True)
async def test_non_streaming_text_model_keeps_accepted_response_mode(runtime):
    async with runtime.sessions.begin() as db:
        model = await db.get(Model, runtime.model_id)
        model.capability_profile = {'native_streaming': False}
        model.params = {'streaming': True}
    accepted, _ = await accept(runtime)
    changed = await runtime.client.patch(f'/api/v1/llm/models/{runtime.model_id}', json={
        'capability_profile': {'native_streaming': True},
    })
    assert changed.status_code == 200, changed.text
    requests = []

    def provider_reply(request):
        requests.append(json.loads(request.content))
        return httpx.Response(200, json={
            'id': 'non-streaming-reply', 'choices': [{'index': 0, 'finish_reason': 'stop',
                'message': {'role': 'assistant', 'content': 'Complete supplier response'}}],
        })

    async with httpx.AsyncClient(transport=httpx.MockTransport(provider_reply)) as transport:
        worker = TaskWorker(runtime.sessions, client=transport)
        try:
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
        finally:
            worker.text_pool.shutdown(wait=False)

    assert len(requests) == 1
    assert requests[0]['stream'] is False
    assert requests[0]['messages'] == [{'role': 'user', 'content': 'Frozen prompt'}]
    state = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    node = state['runs'][0]['nodes'][0]
    assert node['task_id'] == accepted['task_ids'][0]
    assert node['status'] == 'succeeded' and node['text'] == 'Complete supplier response'
    assert node['result_set_id']
    task_path = f"/api/v1/film/tasks/{node['task_id']}"
    detail = (await runtime.client.get(task_path + "/result")).json()["data"]
    assert detail["supported_events"] == ["task.status"] and detail["partial_result"] is None
    events = await runtime.client.get(task_path + "/events")
    assert events.status_code == 200 and "event: text.delta" not in events.text
    assert "Complete supplier response" not in events.text


@pytest.mark.asyncio
@pytest.mark.parametrize("responses", [False, True])
@pytest.mark.parametrize("disabled_in_params", [False, True])
async def test_ordinary_omni_text_generation_keeps_its_frozen_request_without_check_options(
    runtime, responses, disabled_in_params,
):
    async with runtime.sessions.begin() as db:
        model = await db.get(Model, runtime.model_id)
        model.name = 'qwen3.8-omni-flash'
        model.params = {'temperature': 0.3, 'use_responses_api': responses,
                        'disable_streaming': disabled_in_params}
        provider = await db.get(Provider, runtime.provider_id)
        provider.provider_key = 'aliyun_bailian'
    await accept(runtime)
    async with runtime.sessions.begin() as db:
        model = await db.get(Model, runtime.model_id)
        model.params = {'temperature': 0.9}

    requests = []
    def provider_reply(request):
        body = json.loads(request.content)
        requests.append(body)
        assert body['stream'] is True
        if responses:
            assert request.url.path == '/v1/responses'
            assert 'enable_thinking' not in body
            events = [{'type': 'response.output_text.delta', 'delta': 'Ordinary text'},
                      {'type': 'response.completed', 'response': {'status': 'completed'}}]
            return httpx.Response(200, headers={'content-type': 'text/event-stream'},
                                  text=''.join(f'data: {json.dumps(event)}\n\n' for event in events))
        assert request.url.path == '/v1/chat/completions'
        assert body['model'] == 'qwen3.8-omni-flash' and body['temperature'] == 0.3
        assert body['enable_thinking'] is False
        assert not {'modalities', 'reasoning_effort', 'response_format'} & body.keys()
        chunk = {'choices': [{'index': 0, 'delta': {'role': 'assistant', 'content': 'Ordinary text'},
                              'finish_reason': 'stop'}]}
        return httpx.Response(200, text=f'data: {json.dumps(chunk)}\n\ndata: [DONE]\n\n',
                              headers={'Content-Type': 'text/event-stream'})

    async with httpx.AsyncClient(transport=httpx.MockTransport(provider_reply)) as transport:
        worker = TaskWorker(runtime.sessions, client=transport)
        try:
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
        finally:
            worker.text_pool.shutdown(wait=False)
    assert requests
    state = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    node = state['runs'][0]['nodes'][0]
    assert node['status'] == 'succeeded' and node['text'] == 'Ordinary text'


@pytest.mark.asyncio
async def test_frozen_text_stream_persists_partial_and_keeps_result_readable(runtime, monkeypatch):
    accepted, preview = await accept(runtime)
    assert 'private-secret' not in str(preview)
    assert 'model-private-secret' not in str(preview)
    async with runtime.sessions.begin() as db:
        model = await db.get(Model, runtime.model_id)
        model.params = {'temperature': 0.9, 'default_headers': {'Authorization': 'Bearer rotated'}}
        provider = await db.get(Provider, runtime.provider_id)
        provider.api_key = 'changed-secret'
    calls = []
    class FakeModel:
        def __init__(self, **params):
            calls.append(params)
        async def astream(self, messages):
            assert messages[0].content == 'Frozen prompt'
            yield SimpleNamespace(content='First ')
            state = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
            assert state['runs'][0]['nodes'][0]['text'] == 'First '
            assert state['current_outputs'] == {}
            yield SimpleNamespace(content='second')
    monkeypatch.setattr('app.task_worker.build_langchain_chat', FakeModel)
    worker = TaskWorker(runtime.sessions)
    await worker.tick()
    await asyncio.gather(*worker.jobs.values())
    worker.text_pool.shutdown(wait=False)
    assert len(calls) == 1
    assert calls[0]['model'] == 'frozen-model'
    assert calls[0]['temperature'] == 0.3
    assert calls[0]['base_url'] == 'https://frozen.test/v1'
    assert calls[0]['api_key'] == 'changed-secret'
    assert calls[0]['default_headers']['Authorization'] == 'Bearer rotated'
    state = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    node = state['runs'][0]['nodes'][0]
    assert node['task_id'] == accepted['task_ids'][0]
    assert node['status'] == 'succeeded'
    assert node['text'] == 'First second'
    assert node['result_set_id']
    assert state['current_outputs'] == {}
    assert (await runtime.client.get(runtime.url)).json()['data']['revision'] == 1
    assert 'private-secret' not in str(state)


@pytest.mark.asyncio
async def test_success_current_output_receipt_replay_and_failure_keep_prior_publication(runtime, monkeypatch):
    accepted, preview = await accept(runtime)
    request = {'request_id': 'run', 'preview_token': preview['preview_token']}
    busy = await runtime.client.post(runtime.url + '/runs', json={**request, 'request_id': 'overlap'})
    assert busy.status_code == 409 and busy.json()['detail']['code'] == 'RUN_SCOPE_BUSY'
    assert busy.json()['detail']['blocks'] == ['run']
    class GoodModel:
        def __init__(self, **params):
            assert params['max_retries'] == 0
        async def astream(self, messages):
            yield SimpleNamespace(content='Complete output')
    monkeypatch.setattr('app.task_worker.build_langchain_chat', GoodModel)
    worker = TaskWorker(runtime.sessions)
    await worker.tick()
    await asyncio.gather(*worker.jobs.values())
    state = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    assert state['current_outputs']['m'][0]['text'] == 'Complete output'
    assert state['runs'][0]['nodes'][0]['current_output_updated']
    # Changing only a name advances revision but does not change effective input.
    runtime.document['name'] = 'renamed'
    assert (await runtime.client.put(runtime.url, json={'request_id': 'rename', 'expected_revision': 1, 'document': runtime.document})).status_code == 200
    replay = await runtime.client.post(runtime.url + '/runs', json=request)
    assert replay.json()['data'] == accepted
    assert (await runtime.client.post(runtime.url + '/runs', json={**request, 'preview_token': 'different'})).status_code == 409
    assert (await runtime.client.post(runtime.url + '/runs', json={**request, 'request_id': 'stale'})).json()['detail']['code'] == 'PREVIEW_STALE'
    await accept(runtime, 'second')
    calls = []
    class FailingModel:
        def __init__(self, **params):
            assert params['max_retries'] == 0
        async def astream(self, messages):
            calls.append('provider request')
            yield SimpleNamespace(content='Incomplete')
            raise httpx.ReadError('acceptance unknown')
    monkeypatch.setattr('app.task_worker.build_langchain_chat', FailingModel)
    await worker.tick()
    await asyncio.gather(*worker.jobs.values())
    await worker.tick()
    assert calls == ['provider request']
    state = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    assert state['current_outputs']['m'][0]['text'] == 'Complete output'
    failed = next(node for run in state['runs'] for node in run['nodes'] if node['status'] == 'failed')
    assert failed['text'] == 'Incomplete'
    assert failed['outputs'][0]['text'] == 'Incomplete'
    assert failed['result_set_id'] is None
    assert all(run['lifecycle'] == 'finished' for run in state['runs'])
    worker.text_pool.shutdown(wait=False)

    async with runtime.sessions.begin() as db:
        provider = await db.get(Provider, runtime.provider_id)
        provider.base_url = 'https://frozen.test:invalid/v1'
    state = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    assert state['current_outputs']['m'][0]['text'] == 'Complete output'
    blocked = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'm'})).json()['data']
    assert not blocked['can_run'] and blocked['preview_token'] is None
    assert any(issue['code'] == 'MODEL_UNAVAILABLE' for issue in blocked['diagnostics'])


@pytest.mark.asyncio
async def test_activity_guards_allow_edits_but_reject_card_canvas_project_deletion(runtime):
    await accept(runtime)
    changed = {**runtime.document, 'cards': []}
    response = await runtime.client.put(runtime.url, json={'request_id': 'delete-card', 'expected_revision': 1, 'document': changed})
    assert response.status_code == 409
    assert response.json()['detail']['code'] == 'RUN_SCOPE_BUSY'
    rejected = await runtime.client.delete(runtime.url, params={**canvas_params(runtime.url), **({'expected_revision': 1})})
    assert rejected.status_code == 409 and rejected.json()['detail']['code'] == 'RUN_SCOPE_BUSY'
    assert (await runtime.client.delete('/projects/' + runtime.project_id)).status_code == 409


@pytest.mark.asyncio
@pytest.mark.parametrize('terminal', ['queued_cancel', 'running_cancel', 'failure', 'expiry', 'interruption'])
async def test_every_task_terminal_path_finishes_canvas_and_releases_scope(runtime, terminal, monkeypatch):
    from app.services.task_service import TaskService, utcnow
    from datetime import timedelta
    accepted, _ = await accept(runtime)
    task_id = accepted['task_ids'][0]
    async with runtime.sessions.begin() as db:
        service = TaskService(db)
        if terminal != 'queued_cancel':
            assert await service.claim(task_id, worker_id='old-worker')
        if terminal in ('queued_cancel', 'running_cancel'):
            await service.request_cancel(task_id)
            if terminal == 'running_cancel':
                await service.finish(task_id, result={'text': 'late result'})
        elif terminal == 'failure':
            await service.finish(task_id, error_code='expected_failure', error='controlled')
        elif terminal == 'expiry':
            now = utcnow() + timedelta(days=2)
            monkeypatch.setattr('app.services.task_service.utcnow', lambda: now)
            await service.expire_tasks()
        else:
            await service.interrupt_previous_workers(worker_id='new-worker')
    state = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    node = state['runs'][0]['nodes'][0]
    assert node['status'] in ('failed', 'cancelled')
    assert state['runs'][0]['lifecycle'] == 'finished'
    assert node['result_set_id'] is None and state['current_outputs'] == {}
    await accept(runtime, 'after-terminal')


@pytest.mark.asyncio
async def test_related_edit_keeps_completed_text_only_in_history(runtime, monkeypatch):
    await accept(runtime)
    changed = {**runtime.document, 'cards': [{**runtime.document['cards'][0],
        'prompt': {'segments': [{'id': 'new', 'kind': 'text', 'text': 'New prompt'}]}}]}
    assert (await runtime.client.put(runtime.url, json={'request_id': 'edit', 'expected_revision': 1, 'document': changed})).status_code == 200
    class FakeModel:
        def __init__(self, **_params):
            pass
        async def astream(self, messages):
            assert messages[0].content == 'Frozen prompt'
            yield SimpleNamespace(content='Historical result')
    monkeypatch.setattr('app.task_worker.build_langchain_chat', FakeModel)
    worker = TaskWorker(runtime.sessions)
    await worker.tick()
    await asyncio.gather(*worker.jobs.values())
    state = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    assert state['runs'][0]['nodes'][0]['result_set_id']
    assert not state['runs'][0]['nodes'][0]['current_output_updated']
    assert state['current_outputs'] == {}
    worker.text_pool.shutdown(wait=False)


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['mysql'], indirect=True)
async def test_mysql_same_receipt_and_overlap_admission_are_atomic(runtime):
    preview = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'm'})).json()['data']
    body = {'request_id': 'raced', 'preview_token': preview['preview_token']}
    responses = await asyncio.gather(*(runtime.client.post(runtime.url + '/runs', json=body) for _ in range(5)))
    assert all(response.status_code == 200 for response in responses), [response.text for response in responses]
    accepted = responses[0].json()['data']
    assert all(response.json()['data'] == accepted for response in responses)
    overlaps = await asyncio.gather(*(runtime.client.post(runtime.url + '/runs', json={**body, 'request_id': f'independent-{i}'}) for i in range(4)))
    assert all(response.status_code == 409 and response.json()['detail']['code'] == 'RUN_SCOPE_BUSY' for response in overlaps)
    snapshot = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    assert len(snapshot['runs']) == 1 and len(snapshot['runs'][0]['nodes']) == 1
    assert snapshot['cursor'] == 1


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['mysql'], indirect=True)
async def test_mysql_snapshot_waits_for_committed_text_and_replay_follows_consistent_cut(runtime):
    from app.services.task_service import TaskService
    from app.services.generation_canvas.stream import stream_events
    accepted, _ = await accept(runtime)
    task_id = accepted['task_ids'][0]
    async with runtime.sessions.begin() as db:
        assert await TaskService(db).claim(task_id, worker_id='stream-worker')
    writer = runtime.sessions()
    await TaskService(writer).append_canvas_text(task_id, 'committed-first')
    snapshot_future = asyncio.create_task(runtime.client.get(runtime.url + '/runtime'))
    await asyncio.sleep(.1)
    assert not snapshot_future.done()  # head lock prevents an inconsistent cursor/facts cut
    await writer.commit()
    await writer.close()
    snapshot = (await snapshot_future).json()['data']
    assert snapshot['runs'][0]['nodes'][0]['text'] == 'committed-first'
    cursor = snapshot['cursor']
    async with runtime.sessions.begin() as db:
        await TaskService(db).append_canvas_text(task_id, '-second')
    stream = stream_events(runtime.sessions, runtime.project_id, runtime.canvas_id, cursor)
    event = await anext(stream)
    await stream.aclose()
    assert 'text.delta' in event and '-second' in event
    assert f'id: {cursor + 1}\n' in event
    # Future/expired cursors recover with an authoritative snapshot, never generation.
    stream = stream_events(runtime.sessions, runtime.project_id, runtime.canvas_id, cursor + 1000)
    reset = await anext(stream)
    await stream.aclose()
    assert 'event: snapshot' in reset and 'committed-first-second' in reset


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['mysql'], indirect=True)
async def test_mysql_distinct_tasks_serialize_canvas_event_commit_order(runtime):
    from app.services.task_service import TaskService
    from app.services.generation_canvas.stream import stream_events
    second_card = {**runtime.document['cards'][0], 'id': 'second'}
    runtime.document['cards'].append(second_card)
    assert (await runtime.client.put(runtime.url, json={'request_id': 'second-card', 'expected_revision': 1, 'document': runtime.document})).status_code == 200
    first, _ = await accept(runtime, 'first-run')
    preview = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'second'})).json()['data']
    second = (await runtime.client.post(runtime.url + '/runs', json={'request_id': 'second-run', 'preview_token': preview['preview_token']})).json()['data']
    async with runtime.sessions.begin() as db:
        for task_id in first['task_ids'] + second['task_ids']:
            assert await TaskService(db).claim(task_id, worker_id='worker')
    cut = (await runtime.client.get(runtime.url + '/runtime')).json()['data']['cursor']
    first_writer, second_writer = runtime.sessions(), runtime.sessions()
    await TaskService(first_writer).append_canvas_text(first['task_ids'][0], 'first-commit')
    later = asyncio.create_task(TaskService(second_writer).append_canvas_text(second['task_ids'][0], 'second-commit'))
    await asyncio.sleep(.1)
    assert not later.done()
    await first_writer.commit()
    assert await later
    await second_writer.commit()
    await first_writer.close()
    await second_writer.close()
    stream = stream_events(runtime.sessions, runtime.project_id, runtime.canvas_id, cut)
    events = [await anext(stream), await anext(stream)]
    await stream.aclose()
    assert f'id: {cut + 1}\n' in events[0] and 'first-commit' in events[0]
    assert f'id: {cut + 2}\n' in events[1] and 'second-commit' in events[1]


@pytest.mark.asyncio
async def test_single_card_uses_published_input_without_executing_upstream_and_rejects_stale_input(runtime, monkeypatch):
    calls = []
    class FakeModel:
        def __init__(self, **_params):
            pass
        async def astream(self, messages):
            calls.append(messages[0].content)
            yield SimpleNamespace(content='Actual source')
    monkeypatch.setattr('app.task_worker.build_langchain_chat', FakeModel)
    worker = TaskWorker(runtime.sessions)
    await accept(runtime)
    await worker.tick()
    await asyncio.gather(*worker.jobs.values())
    source = {'canvas_id': runtime.canvas_id, 'card_id': 'm', 'port_id': 'text', 'position': 0}
    runtime.document['cards'].append({'id': 'consumer', 'type': 'model.text', 'model_id': runtime.model_id,
        'prompt': {'segments': [{'kind': 'reference', 'id': 'ref', 'source': source}]}})
    runtime.document['edges'] = [{'id': 'input', 'source_card': 'm', 'source_port': 'text', 'target_card': 'consumer', 'target_port': 'text'}]
    runtime.document['input_order'] = {'consumer': {'text': ['input']}}
    assert (await runtime.client.put(runtime.url, json={'request_id': 'consumer', 'expected_revision': 1, 'document': bind_document_prompts(runtime.document)})).status_code == 200
    preview = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'consumer'})).json()['data']
    assert preview['can_run'] and preview['execution_nodes'] == ['consumer']
    assert preview['input']['text'] == 'Actual source'
    assert preview['input']['used'][0]['result_set_id']
    accepted = await runtime.client.post(runtime.url + '/runs', json={'request_id': 'consume', 'preview_token': preview['preview_token']})
    assert accepted.status_code == 200
    await worker.tick()
    await asyncio.gather(*worker.jobs.values())
    assert calls == ['Frozen prompt', 'Actual source']
    runtime.document['cards'].append({'id': 'unused', 'type': 'content.text', 'text': 'Unused candidate'})
    runtime.document['edges'].append({'id': 'unused-edge', 'source_card': 'unused', 'source_port': 'text', 'target_card': 'consumer', 'target_port': 'text'})
    runtime.document['input_order']['consumer']['text'] = ['unused-edge', 'input']
    assert (await runtime.client.put(runtime.url, json={'request_id': 'unused', 'expected_revision': 2, 'document': bind_document_prompts(runtime.document)})).status_code == 200
    unchanged = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    assert unchanged['current_outputs']['consumer'][0]['basis_current']
    runtime.document['cards'][0]['prompt']['segments'][0]['text'] = 'changed source basis'
    assert (await runtime.client.put(runtime.url, json={'request_id': 'change-source', 'expected_revision': 3, 'document': bind_document_prompts(runtime.document)})).status_code == 200
    snapshot = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    assert snapshot['current_outputs']['m'][0]['text'] == 'Actual source'
    assert not snapshot['current_outputs']['m'][0]['basis_current']
    assert not snapshot['current_outputs']['consumer'][0]['basis_current']
    stale = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'consumer'})).json()['data']
    assert not stale['can_run'] and any(issue['code'] == 'INPUT_STALE' for issue in stale['diagnostics'])
    worker.text_pool.shutdown(wait=False)


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['mysql'], indirect=True)
async def test_mysql_activity_guard_sees_run_committed_after_earlier_read(runtime):
    from fastapi import HTTPException
    from app.services.generation_canvas.store import CanvasStore
    from app.services.generation_canvas.runtime import ensure_project_idle
    deleting = runtime.sessions()
    await CanvasStore(deleting, runtime.project_id).get(runtime.canvas_id)
    await accept(runtime)
    with pytest.raises(HTTPException) as error:
        await CanvasStore(deleting, runtime.project_id).delete(runtime.canvas_id, expected_revision=1)
    assert error.value.status_code == 409
    await deleting.rollback()
    await CanvasStore(deleting, runtime.project_id).get(runtime.canvas_id)
    with pytest.raises(HTTPException) as error:
        await ensure_project_idle(deleting, runtime.project_id)
    assert error.value.status_code == 409
    await deleting.rollback()
    await deleting.close()


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['mysql', 'app-handler'], indirect=True)
async def test_canvas_cancel_running_intent_retains_scope_until_actual_terminal(runtime):
    from app.services.task_service import TaskService
    accepted, _ = await accept(runtime)
    task_id = accepted['task_ids'][0]
    async with runtime.sessions.begin() as db:
        await TaskService(db).claim(task_id, worker_id='cancel-test')
        await TaskService(db).append_canvas_text(task_id, 'Partial text')
    state = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    node = state['runs'][0]['nodes'][0]
    response = await runtime.client.post(runtime.url + f"/runs/{accepted['run_id']}/nodes/{node['id']}/cancel")
    assert response.status_code == 200, response.text
    state = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    node = state['runs'][0]['nodes'][0]
    assert node['status'] == 'running' and node['stage'] == 'cancelling'
    assert node['basis']['input']['text'] == 'Frozen prompt'
    preview = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'm'})).json()['data']
    busy = await runtime.client.post(runtime.url + '/runs', json={'request_id': 'still-busy', 'preview_token': preview['preview_token']})
    assert busy.status_code == 409
    async with runtime.sessions.begin() as db:
        await TaskService(db).finish(task_id, result={'text': 'late result'})
    terminal = (await runtime.client.post(runtime.url + f"/runs/{accepted['run_id']}/cancel")).json()['data']
    assert terminal['nodes'][0]['status'] == 'cancelled'
    assert terminal['nodes'][0]['text'] == 'Partial text'
    assert terminal['nodes'][0]['result_set_id'] is None
    assert terminal['nodes'][0]['outputs'][0]['text'] == 'Partial text'
    await accept(runtime, 'released')


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['mysql', 'app-handler'], indirect=True)
async def test_saved_unfinished_content_has_immutable_origin_and_independent_text(runtime):
    from app.services.task_service import TaskService
    accepted, _ = await accept(runtime)
    async with runtime.sessions.begin() as db:
        service = TaskService(db)
        task_id = accepted['task_ids'][0]
        await service.claim(task_id, worker_id='partial')
        await service.append_canvas_text(task_id, 'Unfinished original')
        await service.finish(task_id, error_code='provider_failed', error='controlled')
    state = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    node = state['runs'][0]['nodes'][0]
    response = await runtime.client.get(runtime.url + f"/runs/{accepted['run_id']}/nodes/{node['id']}/outputs/0/content")
    assert response.status_code == 200, response.text
    card = response.json()['data']
    assert card['text'] == 'Unfinished original'
    assert card['origin'] == {'canvas_id': runtime.canvas_id, 'run_id': accepted['run_id'], 'node_id': node['id'], 'position': 0, 'incomplete': True}
    # Provenance claims must match the saved historical body, ownership and status.
    from copy import deepcopy
    for index, mutate in enumerate(('body', 'status', 'canvas')):
        forged = deepcopy(card)
        if mutate == 'body':
            forged['text'] = 'Fabricated body'
        elif mutate == 'status':
            forged['origin']['incomplete'] = False
        else:
            forged['origin']['canvas_id'] = 'other-canvas'
        rejected = await runtime.client.put(runtime.url, json={'request_id': f'forged-{index}', 'expected_revision': 1,
            'document': {**runtime.document, 'cards': [*runtime.document['cards'], forged]}})
        assert rejected.status_code == 422
        assert (rejected.json().get('data') or rejected.json().get('detail'))['code'] == 'INVALID_ORIGIN'
    runtime.document['cards'].append(card)
    assert (await runtime.client.put(runtime.url, json={'request_id': 'save-partial', 'expected_revision': 1, 'document': runtime.document})).status_code == 200
    runtime.document['cards'][-1]['text'] = 'Independent edit'
    assert (await runtime.client.put(runtime.url, json={'request_id': 'edit-independent', 'expected_revision': 2, 'document': runtime.document})).status_code == 200
    runtime.document['cards'][-1]['origin']['incomplete'] = False
    tamper = await runtime.client.put(runtime.url, json={'request_id': 'tamper', 'expected_revision': 3, 'document': runtime.document})
    assert tamper.status_code == 422
    assert (tamper.json().get('data') or tamper.json().get('detail'))['code'] == 'IMMUTABLE_ORIGIN'
    history = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    assert history['runs'][0]['nodes'][0]['text'] == 'Unfinished original'
    assert history['current_outputs'] == {}


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['app-handler'], indirect=True)
async def test_queued_cancel_targets_history_and_structured_errors_after_source_removed(runtime):
    accepted, _ = await accept(runtime)
    snapshot = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    node = snapshot['runs'][0]['nodes'][0]
    invalid = await runtime.client.post(runtime.url + f"/runs/{accepted['run_id']}/nodes/wrong/cancel")
    assert invalid.status_code == 404
    assert invalid.json()['data']['code'] == 'NODE_NOT_FOUND'
    response = await runtime.client.post(runtime.url + f"/runs/{accepted['run_id']}/cancel")
    assert response.status_code == 200
    assert response.json()['data']['nodes'][0]['status'] == 'cancelled'
    removed = {**runtime.document, 'cards': []}
    assert (await runtime.client.put(runtime.url, json={'request_id': 'remove-terminal', 'expected_revision': 1, 'document': removed})).status_code == 200
    history = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    assert history['runs'][0]['nodes'][0]['id'] == node['id']
    assert history['runs'][0]['nodes'][0]['basis']['input']['text'] == 'Frozen prompt'
    task_page = await runtime.client.get('/api/v1/film/tasks', params={**canvas_params('/api/v1/film/tasks'), **({'project_id': runtime.project_id})})
    assert task_page.status_code == 200, task_page.text
    source = task_page.json()['data']['items'][0]['source']
    assert source['canvas_id'] == runtime.canvas_id and source['run_id'] == accepted['run_id'] and source['node_id'] == node['id']
    assert 'private-secret' not in str(history) and 'model-private-secret' not in str(history)
    replay = await runtime.client.post(runtime.url + f"/runs/{accepted['run_id']}/nodes/{node['id']}/cancel")
    assert replay.json()['data']['nodes'][0]['status'] == 'cancelled'


@pytest.mark.asyncio
async def test_lost_cancel_response_observes_real_worker_without_reexecution(runtime, monkeypatch):
    started, release = asyncio.Event(), asyncio.Event()
    calls = []
    class ControlledModel:
        def __init__(self, **_params):
            pass
        async def astream(self, _messages):
            calls.append('one external request')
            yield SimpleNamespace(content='Retained partial')
            started.set()
            await release.wait()
            yield SimpleNamespace(content='Discarded after cancellation')
    monkeypatch.setattr('app.task_worker.build_langchain_chat', ControlledModel)
    accepted, _ = await accept(runtime)
    worker = TaskWorker(runtime.sessions)
    await worker.tick()
    await asyncio.wait_for(started.wait(), 3)
    class LostResponse(httpx.ASGITransport):
        async def handle_async_request(self, request):
            await super().handle_async_request(request)
            raise httpx.ReadError('cancel response lost')
    try:
        async with httpx.AsyncClient(transport=LostResponse(app=runtime.app), base_url='http://test') as lossy:
            with pytest.raises(httpx.ReadError):
                await lossy.post(runtime.url + f"/runs/{accepted['run_id']}/cancel")
        state = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
        node = state['runs'][0]['nodes'][0]
        assert node['status'] == 'running' and node['stage'] == 'cancelling'
        assert state['runs'][0]['lifecycle'] == 'active'
        preview = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'm'})).json()['data']
        busy = await runtime.client.post(runtime.url + '/runs', json={'request_id': 'unknown-cancel-overlap', 'preview_token': preview['preview_token']})
        assert busy.status_code == 409
    finally:
        release.set()
        await asyncio.gather(*worker.jobs.values())
        worker.text_pool.shutdown(wait=False)
    terminal = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    assert terminal['runs'][0]['nodes'][0]['status'] == 'cancelled'
    assert terminal['runs'][0]['nodes'][0]['text'] == 'Retained partial'
    assert terminal['current_outputs'] == {} and calls == ['one external request']


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['mysql'], indirect=True)
async def test_terminal_canonical_text_replay_converges_and_stream_observes_next_run(runtime):
    import json
    from app.services.task_service import TaskService
    from app.services.generation_canvas.stream import stream_events
    accepted, _ = await accept(runtime)
    async with runtime.sessions.begin() as db:
        await TaskService(db).claim(accepted['task_ids'][0], worker_id='canonical')
        await TaskService(db).append_canvas_text(accepted['task_ids'][0], 'Provisional body')
    cut = (await runtime.client.get(runtime.url + '/runtime')).json()['data']['cursor']
    async with runtime.sessions.begin() as db:
        await TaskService(db).finish(accepted['task_ids'][0], result={'text': 'Canonical final body'})
    stream = stream_events(runtime.sessions, runtime.project_id, runtime.canvas_id, cut)
    try:
        terminal = json.loads((await anext(stream)).split('data: ', 1)[1])
        assert terminal['type'] == 'node.finished'
        assert terminal['payload']['node']['text'] == 'Canonical final body'
        assert terminal['payload']['node']['outputs'][0]['text'] == 'Canonical final body'
        finished = json.loads((await anext(stream)).split('data: ', 1)[1])
        assert finished['type'] == 'run.finished'
        second, _ = await accept(runtime, 'second-on-same-stream')
        following = json.loads((await anext(stream)).split('data: ', 1)[1])
        assert following['type'] == 'node.updated' and following['run_id'] == second['run_id']
        snapshot = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
        assert next(run for run in snapshot['runs'] if run['id'] == accepted['run_id'])['nodes'][0]['text'] == 'Canonical final body'
        assert snapshot['current_outputs']['m'][0]['text'] == 'Canonical final body'
    finally:
        await stream.aclose()


@pytest.mark.asyncio
async def test_bound_creative_basis_runs_through_worker_and_publishes_typed_output(runtime, monkeypatch):
    """公开保存、预检、执行和结果读取共享同一输入绑定。"""
    source = {'canvas_id': runtime.canvas_id, 'card_id': 'basis', 'port_id': 'text', 'position': 0}
    runtime.document['cards'] = [
        {'id': 'basis', 'type': 'content.basis', 'text': '张三望向门口', 'source_locator': '导入段落'},
        {'id': 'm', 'type': 'model.text', 'model_id': runtime.model_id,
         'input_bindings': [{'id': 'selected', 'source': source, 'input_port': 'text'}],
         'prompt': {'segments': [{'id': 'mention', 'kind': 'reference', 'binding_id': 'selected'}]}},
    ]
    runtime.document['edges'] = [{'id': 'edge', 'source_card': 'basis', 'source_port': 'text',
                                  'target_card': 'm', 'target_port': 'text'}]
    runtime.document['input_order'] = {'m': {'text': ['edge']}}
    response = await runtime.client.put(runtime.url, json={'request_id': 'basis', 'expected_revision': 1, 'document': runtime.document})
    assert response.status_code == 200, response.text
    accepted, preview = await accept(runtime, 'bound-run')
    assert preview['input']['text'] == '张三望向门口'
    class FakeModel:
        def __init__(self, **_params):
            pass
        async def astream(self, messages):
            assert messages[0].content == '张三望向门口'
            yield SimpleNamespace(content='门口传来敲门声')
    monkeypatch.setattr('app.task_worker.build_langchain_chat', FakeModel)
    worker = TaskWorker(runtime.sessions)
    await worker.tick()
    await asyncio.gather(*worker.jobs.values())
    worker.text_pool.shutdown(wait=False)
    state = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    run = next(item for item in state['runs'] if item['id'] == accepted['run_id'])
    assert run['nodes'][0]['status'] == 'succeeded'
    outputs = (await runtime.client.get(runtime.url + '/cards/m/outputs')).json()['data']
    assert outputs['outputs'][0]['payload'] == {'kind': 'text', 'text': '门口传来敲门声'}


@pytest.mark.asyncio
async def test_snapshot_keeps_admission_order_when_run_timestamps_tie_and_events_are_pruned(runtime, monkeypatch):
    """Public snapshots retain accepted order, independently of clock precision or UUID order."""
    from datetime import datetime
    from itertools import count
    from sqlalchemy import delete, select, update
    from app.models.generation_canvas import CanvasEvent, CanvasRun, CanvasRunNode
    ids = count(2**128 - 1, -1)
    monkeypatch.setattr('app.services.generation_canvas.runtime.uuid4', lambda: SimpleNamespace(hex=f'{next(ids):032x}'))
    class FakeModel:
        def __init__(self, **_params):
            pass
        async def astream(self, _messages):
            yield SimpleNamespace(content='first result')
    monkeypatch.setattr('app.task_worker.build_langchain_chat', FakeModel)
    first, _ = await accept(runtime, 'first-in-same-second')
    worker = TaskWorker(runtime.sessions)
    await worker.tick()
    await asyncio.gather(*worker.jobs.values())
    worker.text_pool.shutdown(wait=False)
    second, _ = await accept(runtime, 'second-in-same-second')
    assert first['run_id'] > second['run_id'], 'UUID order deliberately opposes admission order'
    # Control the database clock boundary to reproduce second-precision production timestamps.
    async with runtime.sessions.begin() as db:
        await db.execute(update(CanvasRun).where(CanvasRun.canvas_id == runtime.canvas_id)
                         .values(created_at=datetime(2026, 10, 29, 12, 0, 0)))
    state = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    assert [run['id'] for run in state['runs']] == [first['run_id'], second['run_id']]
    assert state['runs'][-1]['nodes'][0]['status'] == 'queued'
    async with runtime.sessions.begin() as db:
        await db.execute(delete(CanvasEvent).where(CanvasEvent.canvas_id == runtime.canvas_id))
    recovered = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    assert [run['id'] for run in recovered['runs']] == [first['run_id'], second['run_id']]
    assert recovered['current_outputs'] == state['current_outputs']
    assert [run['accepted_at'] for run in recovered['runs']] == ['2026-10-29T12:00:00Z'] * 2


@pytest.mark.asyncio
async def test_task_settlement_rolls_back_with_facts_and_repeated_finish_does_not_publish_twice(runtime):
    """任务、成果、占用和事件同事务回滚；重复终态不重复交付。"""
    from app.services.task_service import TaskService
    from app.services.generation_canvas.runtime import CanvasRuntime
    accepted, _ = await accept(runtime)
    task_id = accepted['task_ids'][0]
    async with runtime.sessions.begin() as db:
        assert await TaskService(db).claim(task_id, worker_id='settlement-test')
    before = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    async with runtime.sessions() as db:
        assert await TaskService(db).finish(task_id, result={'text': 'complete'})
        snapshot = await CanvasRuntime(db, runtime.project_id).snapshot(runtime.canvas_id)
        assert snapshot.runs[0].nodes[0].status == 'succeeded'
        assert snapshot.current_outputs['m'][0].text == 'complete'
        await db.rollback()
    assert (await runtime.client.get(runtime.url + '/runtime')).json()['data'] == before
    # A rolled-back release must not let another run claim the same model.
    preview = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'm'})).json()['data']
    conflict = await runtime.client.post(runtime.url + '/runs', json={'request_id': 'still-busy', 'preview_token': preview['preview_token']})
    assert conflict.status_code == 409
    async with runtime.sessions.begin() as db:
        assert await TaskService(db).finish(task_id, result={'text': 'complete'})
    finished = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    async with runtime.sessions.begin() as db:
        repeated = await TaskService(db).finish(task_id, result={'text': 'duplicate'})
        assert repeated.result == {'text': 'complete'}
    assert (await runtime.client.get(runtime.url + '/runtime')).json()['data'] == finished


@pytest.mark.asyncio
@pytest.mark.parametrize('outcome', [{'result': {'text': 'complete'}}, {'error': 'failed'}, {'cancelled': True}])
async def test_repeated_terminal_fact_sync_keeps_results_and_events_unchanged(runtime, outcome):
    from sqlalchemy import select
    from app.models.generation_canvas import CanvasEvent, CanvasResultSet
    from app.services.task_service import TaskService
    from app.services.generation_canvas.settlement import sync_task_fact
    accepted, _ = await accept(runtime)
    async with runtime.sessions.begin() as db:
        service = TaskService(db)
        await service.claim(accepted['task_ids'][0], worker_id='repeat-fact')
        task = await service.finish(accepted['task_ids'][0], **outcome)
        async def facts():
            events = list(await db.scalars(select(CanvasEvent).where(CanvasEvent.canvas_id == runtime.canvas_id).order_by(CanvasEvent.cursor)))
            results = list(await db.scalars(select(CanvasResultSet.id).where(CanvasResultSet.canvas_id == runtime.canvas_id)))
            return [event.envelope for event in events], results
        before = await facts()
        await sync_task_fact(db, task, delta='must not append after terminal')
        assert await facts() == before
        assert len(before[1]) == (1 if 'result' in outcome else 0)
        assert [event['type'] for event in before[0]][-2:] == ['node.finished', 'run.finished']
    state = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    assert 'must not append' not in state['runs'][0]['nodes'][0]['text']
    await accept(runtime, 'after-repeat')


@pytest.mark.asyncio
async def test_current_view_refreshes_after_publication_in_same_transaction(runtime):
    from sqlalchemy import select
    from app.models.generation_canvas import CanvasEvent, GenerationCanvas
    from app.services.generation_canvas.current_state import CanvasCurrentState
    from app.services.task_service import TaskService
    accepted, _ = await accept(runtime)
    async with runtime.sessions.begin() as db:
        service = TaskService(db)
        await service.claim(accepted['task_ids'][0], worker_id='view')
        canvas = await db.get(GenerationCanvas, runtime.canvas_id)
        view = CanvasCurrentState(db, runtime.project_id)
        assert await view.current_outputs(canvas) == {}
        await service.finish(accepted['task_ids'][0], result={'text': 'published'})
        outputs = await view.current_outputs(canvas)
        assert outputs['m'][0].text == 'published' and outputs['m'][0].basis_current
        events = list(await db.scalars(select(CanvasEvent).where(CanvasEvent.canvas_id == runtime.canvas_id)))
        finished = next(event.envelope for event in events if event.envelope['type'] == 'node.finished')
        assert finished['payload']['current_outputs'] == {key: [item.model_dump() for item in values] for key, values in outputs.items()}


@pytest.mark.asyncio
async def test_text_card_precheck_survives_key_rotation_and_worker_uses_current_key(runtime):
    async with runtime.sessions.begin() as db:
        (await db.get(Provider, runtime.provider_id)).base_url = (
            'https://user:preview-secret@frozen.test/v1?api_key=preview-query'
        )
        model = await db.get(Model, runtime.model_id)
        model.params = {**model.params, 'metadata': {
            'provenance': [{'api_key': 'nested-preview-key', 'x-api-key': 'hidden-in-preview', 'flag': 'same'}],
        }}
    preview = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'm'})).json()['data']
    assert preview['can_run']
    assert 'hidden-in-preview' not in str(preview)
    async with runtime.sessions.begin() as db:
        (await db.get(Provider, runtime.provider_id)).api_key = 'after-preview'
    response = await runtime.client.post(runtime.url + '/runs', json={
        'request_id': 'rotated', 'preview_token': preview['preview_token'],
    })
    assert response.status_code == 200, response.text
    async with runtime.sessions.begin() as db:
        provider = await db.get(Provider, runtime.provider_id)
        provider.api_key = 'after-acceptance'
        provider.base_url = 'https://user:current-secret@frozen.test/v1?api_key=current-query'
        (await db.get(Model, runtime.model_id)).params = {
            'temperature': 0.3, 'default_headers': {'Authorization': 'Bearer new-model-private'},
            'metadata': {'provenance': [{'api_key': 'nested-rotated-key', 'flag': 'same'}]},
        }
    calls = []

    def reply(request):
        calls.append(request)
        chunk = {'choices': [{'index': 0, 'delta': {'content': 'Rotated output'}, 'finish_reason': 'stop'}]}
        return httpx.Response(200, text=f'data: {json.dumps(chunk)}\n\ndata: [DONE]\n\n',
                              headers={'Content-Type': 'text/event-stream'})

    async with httpx.AsyncClient(transport=httpx.MockTransport(reply)) as transport:
        worker = TaskWorker(runtime.sessions, client=transport)
        try:
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
        finally:
            worker.text_pool.shutdown(wait=True)
    request, = calls
    assert base64.b64decode(request.headers['Authorization'].removeprefix('Basic ')) == b'user:current-secret'
    assert request.url.params['api_key'] == 'current-query'
    assert json.loads(request.content)['temperature'] == 0.3
    state = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    assert state['current_outputs']['m'][0]['text'] == 'Rotated output'
    from app.models.generation_canvas import CanvasRunNode
    from app.models.task import Task
    node = state['runs'][0]['nodes'][0]
    async with runtime.sessions() as db:
        task = await db.get(Task, node['task_id'])
        stored = await db.get(CanvasRunNode, node['id'])
        assert stored.execution_snapshot['execution_config'] == {
            'runtime_model_id': runtime.model_id, 'model_name': 'frozen-model',
            'provider_id': runtime.provider_id, 'provider_key': 'openai', 'base_url': 'https://frozen.test/v1',
            'model_params': {'temperature': 0.3, 'default_headers': {},
                             'metadata': {'provenance': [{'flag': 'same'}]}},
        }
        assert task.input_snapshot['execution_config'] == {**stored.execution_snapshot['execution_config'],
                                                           'text_response_mode': 'streaming'}
        snapshots = repr((task.input_snapshot, stored.execution_snapshot))
    for secret in ('private-secret', 'after-preview', 'after-acceptance', 'new-model-private',
                   'preview-secret', 'preview-query', 'current-secret', 'current-query',
                   'nested-preview-key', 'nested-rotated-key'):
        assert secret not in snapshots


@pytest.mark.asyncio
@pytest.mark.parametrize(('change', 'reason'), [
    ('address', 'task_provider_endpoint_changed'),
    ('model', 'task_model_name_changed'),
    ('ownership', 'task_model_binding_changed'),
])
async def test_queued_text_card_refuses_changed_execution_target(runtime, change, reason):
    accepted, _ = await accept(runtime)
    async with runtime.sessions.begin() as db:
        provider = await db.get(Provider, runtime.provider_id)
        model = await db.get(Model, runtime.model_id)
        if change == 'address':
            provider.base_url = 'https://changed.test'
        elif change == 'model':
            model.name = 'changed-model'
        else:
            db.add(Provider(tenant_id='default', id='different-provider', provider_key='openai', name='Other',
                            api_key='other-key', base_url=provider.base_url))
            await db.flush()
            model.provider_id = 'different-provider'
    calls = []

    def unexpected(request):
        calls.append(request)
        return httpx.Response(500)

    async with httpx.AsyncClient(transport=httpx.MockTransport(unexpected)) as transport:
        worker = TaskWorker(runtime.sessions, client=transport)
        try:
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
        finally:
            worker.text_pool.shutdown(wait=True)
    state = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    node = state['runs'][0]['nodes'][0]
    assert node['task_id'] == accepted['task_ids'][0]
    assert node['status'] == 'failed' and node['error_message'] == reason, node
    assert not calls


@pytest.mark.asyncio
async def test_retiring_old_task_preserves_canvas_result_for_review(runtime):
    from app.models.generation_canvas import CanvasResultSet, CanvasRunNode
    from app.models.task import Task
    from app.scripts.retire_legacy_task_snapshots import retire
    from app.services.task_service import TaskService

    accepted, _ = await accept(runtime)
    async with runtime.sessions.begin() as db:
        task = await db.get(Task, accepted['task_ids'][0])
        node = await db.get(CanvasRunNode, task.target_id)
        service = TaskService(db)
        await service.claim(task.id, worker_id='historical')
        await service.finish(task.id, result={'text': 'Historical text'})
        await db.refresh(node)
        result_set = await db.get(CanvasResultSet, node.result_set_id)
        result_set.basis_hash = 'old-credential-dependent-hash'
        old = {**node.execution_snapshot['execution_config'], 'api_key': 'private-secret'}
        old.pop('runtime_model_id')
        node.execution_snapshot = {**node.execution_snapshot, 'execution_config': old}
        task.input_snapshot = {**task.input_snapshot, 'execution_config': old}
    async with runtime.maintenance.begin() as db:
        await retire(db, apply=True)
    task_url = f"/api/v1/film/tasks/{accepted['task_ids'][0]}"
    assert (await runtime.client.get(task_url + '/status')).status_code == 404
    assert (await runtime.client.get(task_url + '/result')).status_code == 404
    state = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    historical, = state['current_outputs']['m']
    assert not historical['basis_current'] and historical['text'] == 'Historical text'
    assert 'private-secret' not in str(state)


@pytest.mark.asyncio
@pytest.mark.parametrize("runtime", ["sqlite", "mysql"], indirect=True)
async def test_public_canvas_text_reconnects_and_retains_only_committed_partial(runtime, monkeypatch):
    from tests.test_chapter_one_shot_tasks import task_subscription

    accepted, _ = await accept(runtime)
    task_id = accepted["task_ids"][0]
    path = f"/api/v1/film/tasks/{task_id}"
    assert (await runtime.client.get(path + "/status")).json()["data"]["supported_events"] == ["task.status", "text.delta"]
    write_more = asyncio.Event()

    class TextWithPrivateBlocks:
        def __init__(self, **_):
            pass

        async def astream(self, _messages):
            yield SimpleNamespace(content=[{"type": "reasoning", "text": "internal reasoning"}])
            yield SimpleNamespace(content="First ")
            await write_more.wait()
            yield SimpleNamespace(content=[{"type": "text", "text": "second"}, {"type": "tool_use", "text": "private call"}])
            yield SimpleNamespace(content=" part")
            await asyncio.Event().wait()

    monkeypatch.setattr("app.task_worker.build_langchain_chat", TextWithPrivateBlocks)

    async def next_delta(read):
        while (frame := await read()) is not None:
            if frame["type"] == "text.delta":
                return frame
        pytest.fail("missing committed text delta")

    worker = TaskWorker(runtime.sessions)
    try:
        async with task_subscription(runtime.app, path + "/events") as (read, _seen):
            await worker.tick()
            job = worker.jobs[task_id]
            first = await next_delta(read)
            assert first["payload"] == {"field": "text", "delta": "First "}
        async with task_subscription(runtime.app, path + "/events", after=first["cursor"]) as (read, seen):
            write_more.set()
            second = await next_delta(read)
            assert second["payload"] == {"field": "text", "delta": "second part"}
            job.cancel()
            await asyncio.gather(job, return_exceptions=True)
            terminal = await read()
            assert terminal["type"] == "task.status" and terminal["payload"]["status"] == "failed"
            output = (await runtime.client.get(path + "/result")).json()["data"]
            assert output["result"] is None
            assert output["partial_result"] == {"field": "text", "text": "First second part"}
            assert output["error_code"] == "execution_interrupted"
            assert await read() is None and seen == [second["cursor"], terminal["cursor"]]
        state = (await runtime.client.get(runtime.url + "/runtime")).json()["data"]
        failed = state["runs"][0]["nodes"][0]
        assert failed["status"] == "failed" and failed["text"] == "First second part"
        assert "internal reasoning" not in str(state) and "private call" not in str(state)

        class NextText:
            def __init__(self, **_):
                pass

            async def astream(self, _messages):
                yield SimpleNamespace(content="New output only")

        monkeypatch.setattr("app.task_worker.build_langchain_chat", NextText)
        next_run, _ = await accept(runtime, "new-run")
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        new_id = next_run["task_ids"][0]
        result = (await runtime.client.get(f"/api/v1/film/tasks/{new_id}/result")).json()["data"]
        assert result["result"]["text"] == "New output only" and result["partial_result"] is None
        old = (await runtime.client.get(path + "/result")).json()["data"]
        assert old["partial_result"]["text"] == "First second part"
    finally:
        for pending in tuple(worker.jobs.values()):
            pending.cancel()
        await asyncio.gather(*worker.jobs.values(), return_exceptions=True)
        worker.text_pool.shutdown(wait=True)


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['independent', 'sqlite'], indirect=True)
async def test_positioned_text_is_the_only_text_sent_to_the_provider(runtime):
    async with runtime.sessions.begin() as db:
        (await db.get(Model, runtime.model_id)).capability_profile = {'native_streaming': False}
    doc = runtime.document
    target = doc['cards'][0]
    note = {'id': 'note', 'type': 'content.text', 'text': '停步'}
    doc['cards'].append(note)
    doc['edges'] = [{'id': 'e', 'source_card': 'note', 'source_port': 'text', 'target_card': 'm', 'target_port': 'text'}]
    doc['input_order'] = {'m': {'text': ['e']}}
    target['input_bindings'] = [{'id': 'quote', 'input_port': 'text', 'prompt_owned': False,
        'source': {'canvas_id': runtime.canvas_id, 'card_id': 'note', 'port_id': 'text', 'position': 0}}]
    ref = {'id': 'left', 'kind': 'reference', 'binding_id': 'quote'}
    fixed = {'id': 'body', 'kind': 'text', 'text': '转身'}
    requests = []

    def provider_reply(request):
        requests.append(json.loads(request.content)['messages'][0]['content'])
        return httpx.Response(200, json={'id': 'reply', 'choices': [{'index': 0, 'finish_reason': 'stop',
            'message': {'role': 'assistant', 'content': '已收到'}}]})

    async with httpx.AsyncClient(transport=httpx.MockTransport(provider_reply)) as transport:
        worker = TaskWorker(runtime.sessions, client=transport)
        try:
            revision = 1
            for segments, expected in [
                ([ref, fixed, {**ref, 'id': 'right'}], '停步转身停步'),
                ([fixed, ref], '转身回头'),
                ([ref, fixed], '听见脚步转身'),
                ([fixed], '转身'),
            ]:
                if revision == 4:
                    # 先更换引用，再在同一保存中移除旧来源。
                    note.update(id='replacement', text='听见脚步')
                    doc['edges'][0]['source_card'] = note['id']
                    target['input_bindings'][0]['source']['card_id'] = note['id']
                target['prompt']['segments'] = segments
                saved = await runtime.client.put(runtime.url, json={'request_id': f'edit-{revision}',
                    'expected_revision': revision, 'document': doc})
                assert saved.status_code == 200, saved.text
                reopened = (await runtime.client.get(runtime.url)).json()['data']['document']
                assert next(card for card in reopened['cards'] if card['id'] == note['id'])['text'] == note['text']
                if revision == 1:
                    # 同次保存删除来源并将引用移交给未曾连线的生成卡，不能绕过保护。
                    dangling = {**doc, 'cards': [{**target, 'id': 'other'}], 'edges': [], 'input_order': {}}
                    rejected = await runtime.client.put(runtime.url, json={'request_id': 'delete-in-use',
                        'expected_revision': revision + 1, 'document': dangling})
                    assert rejected.status_code == 422 and rejected.json()['detail']['code'] == 'REFERENCE_IN_USE'
                    assert rejected.json()['detail']['target']['card_id'] == 'other'
                _, preview = await accept(runtime, f'run-{revision}')
                assert preview['input']['text'] == expected
                revision += 1
                if revision == 2:
                    note['text'] = '回头'
                    (await runtime.client.put(runtime.url, json={'request_id': 'edit-before-worker',
                        'expected_revision': revision, 'document': doc})).raise_for_status()
                    revision += 1
                    assert not requests
                await worker.tick()
                await asyncio.gather(*worker.jobs.values())
                assert requests[-1] == expected
        finally:
            worker.text_pool.shutdown(wait=False)
    assert requests == ['停步转身停步', '转身回头', '听见脚步转身', '转身']
    snapshot = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    assert [run['nodes'][0]['basis']['input']['text'] for run in snapshot['runs']] == requests


@pytest.mark.asyncio
async def test_canvas_stream_stops_before_next_batch_after_project_loss(runtime):
    """供应商回传两批，第一批落地后撤去项目读取，后批不能成为历史或输出。"""
    from app.core.permissions import ProjectAccess
    from tests.test_task_admission import Policy
    from tests.test_task_worker_access import drain

    accepted, _ = await accept(runtime)
    policy = Policy()
    requests = []

    class Stream(httpx.AsyncByteStream):
        async def __aiter__(self):
            for part in ("first", "restricted"):
                body = dict(id="reply", model="frozen-model", object="chat.completion.chunk",
                            created=1, choices=[dict(index=0, delta=dict(content=part))])
                yield ("data: " + json.dumps(body) + "\n\n").encode()
                policy.level = ProjectAccess.NONE
            yield b"data: [DONE]\n\n"

    def supplier(request):
        requests.append(json.loads(request.content))
        return httpx.Response(200, headers={"content-type": "text/event-stream"}, stream=Stream())

    async with httpx.AsyncClient(transport=httpx.MockTransport(supplier)) as transport:
        worker = TaskWorker(runtime.sessions, client=transport, policy=policy)
        try:
            await drain(worker)
        finally:
            worker.text_pool.shutdown()
    assert len(requests) == 1
    path = "/api/v1/film/tasks/" + accepted["task_ids"][0]
    result = (await runtime.client.get(path + "/result")).json()["data"]
    assert result["error_code"] == "task_access_denied", result
    events = (await runtime.client.get(path + "/events")).text
    assert "first" in events and "restricted" not in events
    state = (await runtime.client.get(runtime.url + "/runtime")).json()["data"]
    assert not state["current_outputs"] and "restricted" not in str(state)


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['mysql-first-run'], indirect=True)
async def test_mysql_free_canvas_can_execute_in_its_creation_second(runtime):
    """画布时间精确到微秒，任务只有秒精度。不能拒绝同秒受理的首个任务。"""
    accepted, _ = await accept(runtime)
    received = []

    def reply(request):
        received.append(json.loads(request.content))
        chunk = {'choices': [{'index': 0, 'delta': {'content': 'First'}, 'finish_reason': 'stop'}]}
        return httpx.Response(200, text=f'data: {json.dumps(chunk)}\n\ndata: [DONE]\n\n',
                              headers={'Content-Type': 'text/event-stream'})

    async with httpx.AsyncClient(transport=httpx.MockTransport(reply)) as http:
        worker = TaskWorker(runtime.sessions, client=http)
        try:
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
        finally:
            worker.text_pool.shutdown(wait=False)
    state = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    node = state['runs'][0]['nodes'][0]
    assert node['task_id'] == accepted['task_ids'][0]
    assert node['status'] == 'succeeded' and node['text'] == 'First'
    assert len(received) == 1


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['independent'], indirect=True)
async def test_run_selection_preserves_accepted_items_and_rechecks_material_changes(runtime):
    import copy
    from tests.test_generation_canvas_images import image_card
    await image_card(runtime, 1)
    client, url, document = runtime.client, runtime.url, runtime.document
    other = copy.deepcopy(document['cards'][0])
    other['id'] = 'other'
    document['cards'].append(other)
    async with runtime.sessions.begin() as db:
        db.add(Model(id='only-text', name='text-model', category='text', provider_id=runtime.provider_id))
    document['cards'].append(dict(id='words', type='model.text', model_id='only-text', prompt=copy.deepcopy(other['prompt'])))
    assert (await client.put(url, json={'request_id': 'add', 'expected_revision': 2, 'document': document})).status_code == 200
    items = []
    for card in document['cards']:
        preview = (await client.post(url + '/precheck', json={'card_id': card['id']})).json()['data']
        items.append(dict(card_id=card['id'], request_id='r-' + card['id'], preview_token=preview['preview_token']))
    endpoint = url + '/run-selection'
    for key in ('card_id', 'request_id'):
        invalid = [items[0], {**items[1], key: items[0][key]}]
        assert (await client.post(endpoint, json=invalid)).status_code == 422
    assert (await client.post(endpoint, json=[])).status_code == 422
    mismatch = (await client.post(endpoint, json=[{**items[0], 'card_id': 'other'}])).json()['data']
    assert mismatch[0]['status'] == 'stale'
    document['display_titles'] = {'card:image': 'Renamed'}
    other['prompt']['segments'][0]['text'] = 'Changed'
    assert (await client.put(url, json={'request_id': 'edit', 'expected_revision': 3, 'document': document})).status_code == 200
    result = (await client.post(endpoint, json=items)).json()['data']
    assert [item['status'] for item in result] == ['accepted', 'stale', 'blocked']
    assert result[2].get('receipt') is None
    assert (await client.post(endpoint, json=items)).json()['data'] == result
    busy = (await client.post(endpoint, json=[{**items[0], 'request_id': 'again'}])).json()['data']
    assert busy[0]['status'] == 'busy'
    runs = (await client.get(url + '/runtime')).json()['data']['runs']
    assert [run['id'] for run in runs] == [result[0]['receipt']['run_id']]
    rejected = {key: items[1][key] for key in ('request_id', 'preview_token')}
    lookup = await client.post(url + '/run-receipt', json=rejected)
    assert lookup.status_code == 409
    assert lookup.json()['detail']['code'] == 'PREVIEW_STALE'
    assert lookup.json()['detail']['target']['rejected_card'] == 'other'
    wrong = await client.post(url + '/run-receipt', json={**rejected, 'preview_token': items[0]['preview_token']})
    assert wrong.json()['detail']['code'] == 'IDEMPOTENCY_CONFLICT'
    assert (await client.post(url + '/run-receipt', json={**rejected, 'request_id': 'missing'})).json()['data'] is None
    other['prompt']['segments'][0]['text'] = document['cards'][0]['prompt']['segments'][0]['text']
    assert (await client.put(url, json={'request_id': 'restore', 'expected_revision': 4, 'document': document})).status_code == 200
    assert (await client.post(endpoint, json=items)).json()['data'] == result
    fresh = (await client.post(url + '/precheck', json={'card_id': 'other'})).json()['data']
    retry = {**items[1], 'request_id': 'retry', 'preview_token': fresh['preview_token']}
    assert (await client.post(endpoint, json=[retry])).json()['data'][0]['status'] == 'accepted'


@pytest.mark.asyncio
async def test_single_card_display_rename_does_not_invalidate_first_admission(runtime):
    url = runtime.url
    preview = (await runtime.client.post(url + '/precheck', json={'card_id': 'm'})).json()['data']
    runtime.document['display_titles'] = {'card:m': '新显示名'}
    saved = await runtime.client.put(url, json={'request_id': 'rename', 'expected_revision': 1, 'document': runtime.document})
    assert saved.status_code == 200
    command = {'request_id': 'first', 'preview_token': preview['preview_token']}
    run = await runtime.client.post(url + '/runs', json=command)
    assert run.status_code == 200, run.text
    assert (await runtime.client.post(url + '/runs', json=command)).json() == run.json()


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['app-handler'], indirect=True)
@pytest.mark.parametrize(('outcome', 'error'), [
    ('length', 'response_truncated'),
    ('refusal', 'provider_refused'),
    ('malformed', 'invalid_response'),
    ('unknown', 'dispatch_unknown'),
    ('unavailable', 'provider_failed'),
    ('partial', 'response_partial'),
])
async def test_incomplete_card_text_is_not_published(runtime, outcome, error):
    from tests.test_task_worker_access import drain

    async with runtime.sessions.begin() as db:
        (await db.get(Model, runtime.model_id)).capability_profile = {'native_streaming': outcome == 'partial'}
    accepted, _ = await accept(runtime)
    requests = []

    def supplier(request):
        requests.append(json.loads(request.content))
        if outcome == 'unknown':
            raise httpx.ReadError('controlled disconnect')
        if outcome == 'unavailable':
            return httpx.Response(503)
        if outcome == 'malformed':
            return httpx.Response(200, json={'choices': [{}]})
        if outcome == 'partial':
            chunk = {'choices': [{'index': 0, 'delta': {'content': 'unfinished'}, 'finish_reason': None}]}
            return httpx.Response(200, text=f'data: {json.dumps(chunk)}\n\ndata: [DONE]\n\n',
                                  headers={'Content-Type': 'text/event-stream'})
        return httpx.Response(200, json={'id': 'short', 'choices': [
            {'index': 0, 'message': {'role': 'assistant', 'content': 'unfinished'}, 'finish_reason': outcome},
        ]})

    async with httpx.AsyncClient(transport=httpx.MockTransport(supplier)) as transport:
        worker = TaskWorker(runtime.sessions, client=transport)
        try:
            await drain(worker)
        finally:
            worker.text_pool.shutdown()
    assert len(requests) == 1
    path = '/api/v1/film/tasks/' + accepted['task_ids'][0]
    result = (await runtime.client.get(path + '/result')).json()['data']
    assert result['error_code'] == error, result
    state = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    assert not state['current_outputs']
    assert state['runs'][0]['nodes'][0]['status'] == 'failed'


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['app-handler'], indirect=True)
async def test_card_uses_plain_text_when_optional_model_format_is_unavailable(runtime):
    from tests.test_task_worker_access import drain

    async with runtime.sessions.begin() as db:
        model = await db.get(Model, runtime.model_id)
        model.capability_profile = {'native_streaming': False, 'json_object': False}
        model.params = {'response_format': {'type': 'json_object'}, 'temperature': 0.1}
    accepted, _ = await accept(runtime)
    requests = []

    def supplier(request):
        requests.append(json.loads(request.content))
        return httpx.Response(200, json={'id': 'plain', 'choices': [
            {'index': 0, 'message': {'role': 'assistant', 'content': 'plain text'}, 'finish_reason': 'stop'},
        ], 'usage': {'prompt_tokens': 37, 'completion_tokens': 2}})

    async with httpx.AsyncClient(transport=httpx.MockTransport(supplier)) as transport:
        worker = TaskWorker(runtime.sessions, client=transport)
        try:
            await drain(worker)
        finally:
            worker.text_pool.shutdown()
    body, = requests
    assert 'response_format' not in body and body['temperature'] == 0.1
    assert body['messages'] == [{'role': 'user', 'content': 'Frozen prompt'}]
    state = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
    node = state['runs'][0]['nodes'][0]
    assert node['task_id'] == accepted['task_ids'][0]
    assert node['status'] == 'succeeded' and node['text'] == 'plain text'


@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['app-handler'], indirect=True)
async def test_card_rechecks_text_capability_before_dispatch(runtime):
    from tests.test_task_worker_access import drain

    accepted, _ = await accept(runtime)
    changed = await runtime.client.patch(f'/api/v1/llm/models/{runtime.model_id}', json={
        'capability_profile': {'text_outputs': False},
    })
    assert changed.status_code == 200, changed.text
    requests = []

    def unexpected(request):
        requests.append(request)
        return httpx.Response(500)

    async with httpx.AsyncClient(transport=httpx.MockTransport(unexpected)) as transport:
        worker = TaskWorker(runtime.sessions, client=transport)
        try:
            await drain(worker)
        finally:
            worker.text_pool.shutdown()
    assert not requests
    path = '/api/v1/film/tasks/' + accepted['task_ids'][0]
    result = (await runtime.client.get(path + '/result')).json()['data']
    assert result['error_code'] == 'task_model_unavailable', result
