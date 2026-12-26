"""画布公共 HTTP 边界：真实数据库与服务。"""
from tests.chapter_save import save_chapter
from tests.canvas_prompt_fixtures import bind_document_prompts
from tests.canvas_urls import append_canvas_path, canvas_params, canvas_url, seed_scene_canvas
import asyncio
import httpx
import pytest
import pytest_asyncio
from fastapi import FastAPI
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from app.core.db import Base
from app.dependencies import get_db
from app.models.studio import Project
from sqlalchemy import delete, event, select

@pytest.fixture
def canvas_file_store():
    """真实文件库场景准备；行为断言仍只经过 HTTP。"""
    return {}


@pytest_asyncio.fixture
async def canvas_client(request, monkeypatch, canvas_file_store, tmp_path):
    from app.api.v1.routes.studio.generation_canvases import router
    mysql = getattr(request, 'param', None) in ('mysql', 'app-handler-mysql')
    if mysql:
        from tests.services.test_task_mysql import isolated_database_url
        url = isolated_database_url()
    else:
        url = f'sqlite+aiosqlite:///{tmp_path / "canvas.db"}'
    engine = create_async_engine(url, isolation_level='READ COMMITTED' if mysql else None)
    if getattr(request, 'param', None) == 'foreign-keys':
        @event.listens_for(engine.sync_engine, 'connect')
        def enable_foreign_keys(connection, _record):
            connection.execute('PRAGMA foreign_keys=ON')
    if not mysql:
        async with engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    async with sessions() as db:
        db.add_all([Project(tenant_id='default', id='p', name='项目', style='真人都市'), Project(tenant_id='default', id='other', name='其他', style='真人都市')])
        from app.models.llm import Model, Provider
        from app.bootstrap import bootstrap_all_registries
        bootstrap_all_registries()
        db.add(Provider(tenant_id='default', id='canvas-provider', provider_key='openai', name='openai', base_url='https://example.test'))
        await db.flush()
        profiles = {'text': {'tool_calling': False}, 'image': {'image_modes': {'edit': {'supported': True}}}}
        db.add_all([Model(id=f'canvas-{kind}', name='sora-2' if kind == 'video' else f'canvas-{kind}',
                          category=kind, provider_id='canvas-provider',
                          capability_profile=profiles.get(kind))
                    for kind in ('text', 'image', 'video')])
        await db.commit()
    async with sessions() as db:
        from app.models.generation_canvas import GenerationCanvas
        initial_canvas_ids = set(await db.scalars(select(GenerationCanvas.id)))
    async def database():
        async with sessions() as db:
            try:
                yield db
                await db.commit()
            except Exception:
                await db.rollback()
                raise
    real_app = getattr(request, 'param', None) in ('app-handler', 'app-handler-file', 'app-handler-mysql')
    if real_app:
        from app.main import app
    else:
        app = FastAPI()
        from app.api.v1.routes.studio.chapters import router as chapters_router
        from app.api.v1.routes.studio.directing import router as directing_router
        from app.api.v1.routes.studio.chat_sessions import router as chat_sessions_router
        from app.api.v1.routes.studio.session_transport import router as session_transport_router
        from tests.chat_events import CHAT_SESSIONS
        app.include_router(router, prefix='/canvases')
        app.include_router(chat_sessions_router, prefix=CHAT_SESSIONS)
        app.include_router(session_transport_router, prefix=CHAT_SESSIONS)
        from app.api.v1.routes.studio.projects import router as projects_router
        app.include_router(projects_router, prefix='/projects')
        app.include_router(chapters_router, prefix='/chapters')
        app.include_router(directing_router)
    from app.api.v1.routes.studio.files import router as files_router
    from app.core import storage
    async def upload(**kwargs):
        return None
    async def download(**kwargs):
        return b'media-bytes'
    monkeypatch.setattr(storage, 'upload_file', upload)
    monkeypatch.setattr(storage, 'download_file', download)
    if not real_app:
        app.include_router(files_router, prefix='/files')
    previous_overrides = dict(app.dependency_overrides)
    app.dependency_overrides[get_db] = database
    base_url = 'http://test'
    try:
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url=base_url) as client:
            from tests.directing.test_store import workbench_sessions
            client.canvas_sessions = await workbench_sessions(sessions)
            canvas_file_store["sessions"] = client.canvas_sessions
            yield client
    finally:
        app.dependency_overrides.clear()
        app.dependency_overrides.update(previous_overrides)
    if mysql and not real_app:  # 完整应用使用独立一次性库，保留任务和回执供同库复核。
        async with sessions.begin() as db:
            from app.models.generation_canvas import GenerationCanvas
            ids = list((await db.scalars(select(GenerationCanvas.id).where(GenerationCanvas.id.not_in(initial_canvas_ids)))).all())
            from app.models.generation_canvas import CanvasSaveReceipt
            await db.execute(delete(CanvasSaveReceipt).where(CanvasSaveReceipt.canvas_id.in_(ids)))
            await db.execute(delete(GenerationCanvas).where(GenerationCanvas.id.in_(ids)))
            from app.models.llm import Model, Provider
            await db.execute(delete(Model).where(Model.provider_id == 'canvas-provider'))
            await db.execute(delete(Provider).where(Provider.id == 'canvas-provider'))
            await db.execute(delete(Project).where(Project.id.in_(['p', 'other'])))
    await engine.dispose()

@pytest.mark.asyncio
async def test_first_free_canvas_write_is_atomic_and_replayable(canvas_client):
    from uuid import uuid4
    canvas_id = str(uuid4())
    draft = f'/canvases/drafts/{canvas_id}'
    url = f'/canvases/{canvas_id}'
    initial = (await canvas_client.get(draft)).json()['data']
    assert initial['revision'] == -1
    command = {'expected_revision': 0, 'request_id': 'first-edit', 'document': initial['document']}
    assert (await canvas_client.put(draft, json=command)).status_code == 422
    assert (await canvas_client.get(url)).status_code == 404
    command['document']['cards'] = [{'id': 'card', 'type': 'unknown'}]
    assert (await canvas_client.put(draft, json=command)).status_code == 422
    assert (await canvas_client.get('/canvases')).json()['data']['pagination']['total'] == 0
    command['document']['cards'] = [{'id': 'card', 'type': 'content.text', 'text': '第一笔内容'}]
    saved = await canvas_client.put(draft, json=command)
    assert saved.status_code == 200, saved.text
    assert saved.json()['data']['revision'] == 1
    assert (await canvas_client.put(draft, json=command)).json() == saved.json()
    assert (await canvas_client.put(draft, json={**command, 'request_id': 'other'})).status_code == 409
    assert (await canvas_client.get(url)).json()['data']['document']['cards'][0]['text'] == '第一笔内容'
    assert (await canvas_client.get('/canvases')).json()['data']['pagination']['total'] == 1


@pytest.mark.asyncio
async def test_create_canvas_returns_created_response_and_readable_document(canvas_client):
    response = await seed_scene_canvas(canvas_client, '/canvases/p', json={'name': '新画布'})
    assert response.status_code == 200, response.text
    body = response.json()
    assert body['code'] == 200
    assert body['data']['document']['name'] == '新画布'
    reopened = await canvas_client.get(canvas_url(f"/canvases/p/{body['data']['id']}"))
    assert reopened.json()['data'] == body['data']
    assert 'scene' not in reopened.json()['data']


@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', [None, 'mysql'], indirect=True)
async def test_canvas_list_orders_large_documents_and_keeps_free_scope(canvas_client, canvas_file_store):
    from datetime import datetime
    from app.models.generation_canvas import GenerationCanvas
    from app.schemas.generation_canvas import CanvasDocument

    text = 'large canvas content ' * 50000
    # 共享隔离库可能已有合法自由画布。核对前后完整列表，不能把先前的画布当成项目越界。
    async def listing():
        rows = []
        page = 1
        while True:
            response = await canvas_client.get('/canvases', params={'page': page})
            assert response.status_code == 200, response.text[:500]
            data = response.json()['data']
            rows.extend(data['items'])
            if len(rows) >= data['pagination']['total']:
                assert len(rows) == data['pagination']['total']
                return rows
            assert data['items']
            page += 1

    before = [row['id'] for row in await listing()]
    expected = ['same-b', 'same-a', 'earlier']
    async with canvas_file_store['sessions'].begin() as db:
        for canvas_id, project_id, day in [('same-b', None, 2), ('outside', 'other', 1),
                                           ('earlier', None, 1), ('same-a', None, 2)]:
            document = CanvasDocument(id=canvas_id, project_id=project_id, name=canvas_id,
                cards=[{'id': 'text', 'type': 'content.text', 'text': text}])
            db.add(GenerationCanvas(tenant_id='default', owner_user_id='admin', id=canvas_id, project_id=project_id, kind='scene' if project_id else 'free',
                document=document.model_dump(), created_at=datetime(2026, 1, day), updated_at=datetime(2026, 1, day)))

    result = await listing()
    assert [row['id'] for row in result if row['id'] not in expected] == before
    assert all('document' not in row for row in result)
    canvases = [row for row in result if row['id'] in expected]
    assert [canvas['id'] for canvas in canvases] == expected
    filtered = await canvas_client.get('/canvases', params={'q': 'same', 'page_size': 1})
    assert filtered.json()['data']['pagination']['total'] == 2
    assert [canvas['id'] for canvas in filtered.json()['data']['items']] == ['same-b']
    for canvas in canvases:
        reopened = await canvas_client.get('/canvases/' + canvas['id'])
        assert reopened.json()['data']['document']['cards'][0]['text'] == text
    assert (await canvas_client.get('/canvases/missing')).status_code == 404


@pytest.mark.asyncio
async def test_project_canvas_can_save_empty_text_and_reopen_independently(canvas_client):
    client = canvas_client
    first = (await seed_scene_canvas(client, '/canvases/p', json={'name': '画布一'})).json()['data']
    second = (await seed_scene_canvas(client, '/canvases/p', json={'name': '画布二'})).json()['data']
    document = first['document']
    document['cards'] = [{'id': 'text-one', 'type': 'content.text', 'type_version': 1, 'text': ''}]
    document['name'] = '已命名'
    saved = await client.put(canvas_url(f"/canvases/p/{first['id']}"), json={'request_id': 'save-one', 'expected_revision': 0, 'document': document})
    assert saved.status_code == 200, saved.text
    assert saved.json()['data']['revision'] == 1
    reopened = (await client.get(canvas_url(f"/canvases/p/{first['id']}"))).json()['data']
    assert reopened['document'] == document
    assert reopened['revision'] == 1
    assert (await client.get(canvas_url(f"/canvases/p/{second['id']}"))).json()['data']['document']['cards'] == []
    assert (await client.get(canvas_url(f"/canvases/other/{first['id']}"))).status_code == 404
    assert (await client.delete(canvas_url(f"/canvases/other/{first['id']}"), params={**canvas_params(canvas_url(f"/canvases/other/{first['id']}")), **({'expected_revision': 1})})).status_code == 404
    assert (await client.delete(canvas_url(f"/canvases/p/{second['id']}"), params={**canvas_params(canvas_url(f"/canvases/p/{second['id']}")), **({'expected_revision': 0})})).status_code == 200

@pytest.mark.asyncio
async def test_original_receipt_replays_after_new_revision_and_conflicts_do_not_overwrite(canvas_client):
    client = canvas_client
    canvas = (await seed_scene_canvas(client, '/canvases/p', json={'name': '画布'})).json()['data']
    url = canvas_url(f"/canvases/p/{canvas['id']}")
    command = {'request_id': 'first', 'expected_revision': 0, 'document': canvas['document']}
    original = (await client.put(url, json=command)).json()
    newer = {**command, 'request_id': 'second', 'expected_revision': 1,
             'document': {**canvas['document'], 'name': '新名称'}}
    assert (await client.put(url, json=newer)).json()['data']['revision'] == 2
    assert (await client.put(url, json=command)).json() == original
    conflicting = await client.put(url, json={**command, 'document': newer['document']})
    assert conflicting.status_code == 409
    assert conflicting.json()['detail']['code'] == 'IDEMPOTENCY_CONFLICT'
    stale = await client.put(url, json={**command, 'request_id': 'stale'})
    assert stale.status_code == 409
    assert stale.json()['detail']['code'] == 'REVISION_CONFLICT'
    reopened = (await client.get(url)).json()['data']
    assert reopened['revision'] == 2
    assert reopened['document']['name'] == '新名称'

@pytest.mark.asyncio
@pytest.mark.parametrize('change,code', [
    ({'id': 'another'}, 'INVALID_IDENTITY'),
    ({'cards': [{'id': 'duplicate'}, {'id': 'duplicate'}]}, 'INVALID_CARD_IDENTITY'),
    ({'cards': [{'id': 'bad', 'type': 'unknown'}]}, 'INVALID_DOCUMENT'),
    ({'cards': [{'id': 'bad', 'type_version': 2}]}, 'INVALID_DOCUMENT'),
    ({'cards': [{'id': ''}]}, 'INVALID_DOCUMENT'),
    ({'viewport': {'x': 1}}, 'INVALID_DOCUMENT'),
])
async def test_invalid_document_reports_structural_diagnostic_and_preserves_revision(canvas_client, change, code):
    client = canvas_client
    canvas = (await seed_scene_canvas(client, '/canvases/p', json={'name': '画布'})).json()['data']
    url = canvas_url(f"/canvases/p/{canvas['id']}")
    response = await client.put(url, json={'request_id': 'invalid', 'expected_revision': 0,
                                         'document': {**canvas['document'], **change}})
    assert response.status_code == 422
    diagnostic = response.json()['detail']
    assert diagnostic['code'] == code
    assert diagnostic['target']
    assert diagnostic['blocks'] == ['save']
    assert (await client.get(url)).json()['data']['revision'] == 0

@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['mysql'], indirect=True)
async def test_mysql_real_http_connections_serialize_cas_and_identical_request_races(canvas_client):
    client = canvas_client
    canvas = (await seed_scene_canvas(client, '/canvases/p', json={'name': '并发画布'})).json()['data']
    url = canvas_url(f"/canvases/p/{canvas['id']}")
    commands = [{'request_id': f'competitor-{index}', 'expected_revision': 0,
                 'document': {**canvas['document'], 'name': f'获胜候选-{index}'}} for index in range(4)]
    responses = await asyncio.gather(*(client.put(url, json=command) for command in commands))
    assert sorted(response.status_code for response in responses) == [200, 409, 409, 409]
    winner = next(index for index, response in enumerate(responses) if response.status_code == 200)
    reopened = (await client.get(url)).json()['data']
    assert reopened['revision'] == 1
    assert reopened['document']['name'] == f'获胜候选-{winner}'
    same = {'request_id': 'identical', 'expected_revision': 1, 'document': reopened['document']}
    replies = await asyncio.gather(*(client.put(url, json=same) for _ in range(4)))
    assert [response.status_code for response in replies] == [200, 200, 200, 200]
    assert all(response.json() == replies[0].json() for response in replies)
    assert replies[0].json()['data']['revision'] == 2
    assert (await client.get(url)).json()['data']['revision'] == 2
    same_id = [{**same, 'request_id': 'competing-body', 'expected_revision': 2,
                'document': {**reopened['document'], 'name': f'正文-{index}'}} for index in range(4)]
    replies = await asyncio.gather(*(client.put(url, json=body) for body in same_id))
    assert sorted(response.status_code for response in replies) == [200, 409, 409, 409]
    assert all(response.json()['detail']['code'] == 'IDEMPOTENCY_CONFLICT'
               for response in replies if response.status_code == 409)
    assert (await client.get(url)).json()['data']['revision'] == 3

@pytest.mark.asyncio
async def test_non_object_document_has_machine_readable_save_diagnostic(canvas_client):
    client = canvas_client
    canvas = (await seed_scene_canvas(client, '/canvases/p', json={'name': '画布'})).json()['data']
    response = await client.put(canvas_url(f"/canvases/p/{canvas['id']}"), json={
        'request_id': 'bad-shape', 'expected_revision': 0, 'document': []})
    assert response.status_code == 422
    assert response.json()['detail']['code'] == 'INVALID_DOCUMENT'
    assert response.json()['detail']['blocks'] == ['save']

@pytest.mark.asyncio
async def test_typed_graph_roundtrip_preserves_port_order_and_groups(canvas_client):
    client = canvas_client
    canvas = (await seed_scene_canvas(client, '/canvases/p', json={'name': '图'})).json()['data']
    doc = canvas['document']
    doc.update(cards=[{'id': 'a', 'type': 'content.text', 'text': 'first'},
                      {'id': 'b', 'type': 'content.text', 'text': 'second'},
                      {'id': 'm', 'type': 'model.text', 'model_id': None, 'prompt': {'segments': []}, 'config': {}}],
               edges=[{'id': 'e1', 'source_card': 'a', 'source_port': 'text', 'target_card': 'm', 'target_port': 'text'},
                      {'id': 'e2', 'source_card': 'b', 'source_port': 'text', 'target_card': 'm', 'target_port': 'text'}],
               input_order={'m': {'text': ['e2', 'e1']}},
               groups=[{'id': 'g', 'name': '组一', 'card_ids': ['a', 'm'], 'collapsed': True}])
    url = canvas_url(f"/canvases/p/{canvas['id']}")
    saved = await client.put(url, json={'request_id': 'graph', 'expected_revision': 0, 'document': doc})
    assert saved.status_code == 200, saved.text
    reopened = (await client.get(url)).json()['data']['document']
    assert reopened['input_order'] == {'m': {'text': ['e2', 'e1']}}
    assert reopened['groups'] == [{**group, 'kind': 'group'} for group in doc['groups']]
    assert reopened['cards'][2]['model_id'] is None

@pytest.mark.asyncio
@pytest.mark.parametrize('change,code', [
    ({'edges': [{'id': 'bad', 'source_card': 'absent', 'source_port': 'text', 'target_card': 'm', 'target_port': 'text'}]}, 'INVALID_ENDPOINT'),
    ({'edges': [{'id': 'bad', 'source_card': 'm', 'source_port': 'text', 'target_card': 'm', 'target_port': 'text'}]}, 'SELF_CONNECTION'),
    ({'edges': [{'id': 'e', 'source_card': 'm', 'source_port': 'text', 'target_card': 'n', 'target_port': 'text'},
                {'id': 'f', 'source_card': 'n', 'source_port': 'text', 'target_card': 'm', 'target_port': 'text'}]}, 'GRAPH_CYCLE'),
    ({'input_order': {'m': {'text': ['missing']}}}, 'INVALID_INPUT_ORDER'),
    ({'groups': [{'id': 'g', 'name': '损坏组', 'card_ids': ['missing']}]}, 'INVALID_GROUP'),
])
async def test_invalid_graph_has_located_save_diagnostic(canvas_client, change, code):
    canvas = (await seed_scene_canvas(canvas_client, '/canvases/p', json={})).json()['data']
    document = {**canvas['document'], 'cards': [{'id': 'm', 'type': 'model.text'}, {'id': 'n', 'type': 'model.text'}], **change}
    response = await canvas_client.put(canvas_url(f"/canvases/p/{canvas['id']}"), json={
        'request_id': 'broken-graph', 'expected_revision': 0, 'document': document})
    assert response.status_code == 422
    assert response.json()['detail']['code'] == code
    assert response.json()['detail']['target']

@pytest.mark.asyncio
async def test_new_incompatible_connection_rejected_but_model_switch_keeps_existing_candidates(canvas_client):
    client = canvas_client
    canvas = (await seed_scene_canvas(client, '/canvases/p', json={})).json()['data']
    url = canvas_url(f"/canvases/p/{canvas['id']}")
    doc = {**canvas['document'], 'cards': [{'id': 'a', 'type': 'content.text', 'text': 'x'},
                                        {'id': 'm', 'type': 'model.image'}],
           'edges': [{'id': 'e', 'source_card': 'a', 'source_port': 'text', 'target_card': 'm', 'target_port': 'text'}],
           'input_order': {'m': {'text': ['e']}}}
    assert (await client.put(url, json={'request_id': 'candidate', 'expected_revision': 0, 'document': doc})).status_code == 200
    doc['cards'][1]['model_id'] = 'no-longer-available'
    response = await client.put(url, json={'request_id': 'switch', 'expected_revision': 1, 'document': doc})
    assert response.status_code == 200
    assert (await client.get(url)).json()['data']['document']['edges'] == doc['edges']


@pytest.mark.asyncio
async def test_canvas_uses_registered_image_output_limit(canvas_client):
    from app.dependencies import get_db
    from app.models.llm import Model, Provider
    async for db in canvas_client._transport.app.dependency_overrides[get_db]():
        model = await db.get(Model, 'canvas-image')
        (await db.get(Provider, model.provider_id)).api_key = "fixture"
        model.capability_profile = {'image_modes': {'text_to_image': {'max_outputs': 1}}}
        await db.commit()
    canvas = (await seed_scene_canvas(canvas_client, '/canvases/p', json={})).json()['data']
    url = canvas_url(f"/canvases/p/{canvas['id']}") + '/models/canvas-image/capability'
    assert (await canvas_client.get(url)).json()['data']['max_count'] == 1
    from fastapi import HTTPException
    from app.core.contracts.generation import GenerationCommand
    from app.models.experiment_sessions import ExperimentSession
    from app.services.generation.gate import GenerationEntityGate
    from app.services.generation.submission import GenerationSubmitter
    async for db in canvas_client._transport.app.dependency_overrides[get_db]():
        db.add(ExperimentSession(tenant_id="default", owner_user_id="admin", id="count-check", lab_type="image"))
        await db.flush()
        command = GenerationCommand.model_validate({
            "modality": "image", "operation": "image_generation", "delivery": "async_polling",
            "target": {"kind": "experiment_session", "entity_id": "count-check"},
            "request": {"model_id": "canvas-image", "execution_prompt": "test",
                        "operation_input": {"kind": "image_generation", "count": 2}},
        })
        with pytest.raises(HTTPException, match="count exceeds"):
            await GenerationSubmitter(entity_gate=GenerationEntityGate()).submit_async(db, command)



@pytest.mark.asyncio
async def test_capability_declarations_match_real_dtos_and_video_adapter(canvas_client):
    from app.core.integrations.video_capabilities import VideoModelCapability, register_video_model_capability, clear_video_model_capability_overrides
    register_video_model_capability(provider='vidu', model_prefix='viduq2-pro-canvas-test', capability=VideoModelCapability(
        supports_seed=False, allowed_ratios={'9:16'}, min_seconds=4, max_seconds=8,
        supports_subject_video_reference=True, max_subjects=2))
    try:
        # Subject fields are delivered by Vidu; OpenAI never serializes them.
        from app.models.llm import Model, Provider
        from app.dependencies import get_db
        dependency = canvas_client._transport.app.dependency_overrides[get_db]
        canvas = (await seed_scene_canvas(canvas_client, '/canvases/p', json={})).json()['data']
        base = canvas_url(f"/canvases/p/{canvas['id']}")
        text = (await canvas_client.get(base + '/models/canvas-text/capability')).json()['data']
        assert text['input_ports'] == ['text']
        assert not text['supports_seed']
        async for db in dependency():
            provider = await db.get(Provider, 'canvas-provider')
            provider.provider_key = 'vidu'
            (await db.get(Model, 'canvas-video')).name = 'viduq2-pro-canvas-test'
            await db.commit()
        video = (await canvas_client.get(base + '/models/canvas-video/capability')).json()['data']
        assert video['ratios'] == ['9:16']
        assert video['min_seconds'] == 4 and video['max_seconds'] == 8
        assert video['max_subjects'] == 2 and not video['supports_seed']
        assert 'subject_video' in video['input_ports'] and 'subject_image' not in video['input_ports']
        doc = {**canvas['document'], 'cards': [{'id': 'a', 'type': 'model.video'},
                                            {'id': 'm', 'type': 'model.video', 'model_id': 'canvas-video'}],
               'edges': [{'id': 'e', 'source_card': 'a', 'source_port': 'video', 'target_card': 'm', 'target_port': 'subject_video'}],
               'input_order': {'m': {'subject_video': ['e']}}}
        assert (await canvas_client.put(base, json={'request_id': 'video', 'expected_revision': 0, 'document': doc})).status_code == 200
        # 去掉支持后，新旧视频连线仍可作为候选保存。
        register_video_model_capability(provider='vidu', model_prefix='viduq2-pro-canvas-test', capability=VideoModelCapability())
        assert (await canvas_client.put(base, json={'request_id': 'switch', 'expected_revision': 1, 'document': doc})).status_code == 200
        doc['cards'].append({'id': 'b', 'type': 'model.video'})
        doc['edges'].append({'id': 'f', 'source_card': 'b', 'source_port': 'video', 'target_card': 'm', 'target_port': 'subject_video'})
        doc['input_order']['m']['subject_video'].append('f')
        response = await canvas_client.put(base, json={'request_id': 'new-candidate', 'expected_revision': 2, 'document': doc})
        assert response.status_code == 200, response.text
        reopened = (await canvas_client.get(base)).json()['data']['document']
        assert reopened['input_order']['m']['subject_video'] == ['e', 'f']
        doc['cards'][1]['input_bindings'] = [{'id': 'subject', 'input_port': 'subject_video', 'subject_name': '角色',
            'source': {'canvas_id': canvas['id'], 'card_id': 'b', 'port_id': 'video', 'position': 0}}]
        response = await canvas_client.put(base, json={'request_id': 'adopt-subject', 'expected_revision': 3, 'document': doc})
        assert response.status_code == 422, response.text
        assert response.json()['detail']['code'] == 'UNSUPPORTED_INPUT'
    finally:
        clear_video_model_capability_overrides(provider='vidu')



@pytest.mark.asyncio
async def test_media_uploads_are_project_files_and_canvas_content_protects_them(canvas_client):
    client = canvas_client
    audio = await client.post('/files/upload', files={'file': ('voice.mp3', b'media-bytes', 'audio/mpeg')},
                              data={'project_id': 'p', 'usage_kind': 'generation_upload'})
    assert audio.status_code == 201, audio.text
    file = audio.json()['data']
    assert file['type'] == 'audio'
    assert (await client.get(f"/files/{file['id']}/download")).headers['content-type'] == 'audio/mpeg'
    listed = (await client.get('/files', params={**canvas_params('/files'), **({'project_id': 'p'})})).json()['data']['items']
    assert [item['id'] for item in listed] == [file['id']]
    canvas = (await seed_scene_canvas(client, '/canvases/p', json={'name': '媒体'})).json()['data']
    url = canvas_url(f"/canvases/p/{canvas['id']}")
    document = canvas['document']
    document['cards'] = [{'id': 'audio', 'type': 'content.audio', 'file_id': file['id']},
                         {'id': 'empty-image', 'type': 'content.image'},
                         {'id': 'empty-video', 'type': 'content.video'}]
    saved = await client.put(url, json={'request_id': 'media', 'expected_revision': 0, 'document': document})
    assert saved.status_code == 200, saved.text
    assert (await client.get(url)).json()['data']['document']['cards'][0]['file_id'] == file['id']
    assert (await client.delete(f"/files/{file['id']}")).status_code == 409
    assert (await client.delete(f"/files/{file['id']}/upload-retention", params={**canvas_params(f"/files/{file['id']}/upload-retention"), **({'project_id': 'p'})})).status_code == 409
    assert (await client.delete(url, params={**canvas_params(url), **({'expected_revision': 1})})).status_code == 200
    assert (await client.get('/files', params={**canvas_params('/files'), **({'project_id': 'p'})})).json()['data']['pagination']['total'] == 1
    assert (await client.delete(f"/files/{file['id']}/upload-retention", params={**canvas_params(f"/files/{file['id']}/upload-retention"), **({'project_id': 'other'})})).status_code == 404
    assert (await client.delete(f"/files/{file['id']}/upload-retention", params={**canvas_params(f"/files/{file['id']}/upload-retention"), **({'project_id': 'p'})})).status_code == 200
    assert (await client.delete(f"/files/{file['id']}")).status_code == 200


@pytest.mark.asyncio
async def test_media_card_rejects_missing_foreign_and_wrong_type_files_without_losing_saved_content(canvas_client):
    client = canvas_client
    image = (await client.post('/files/upload', files={'file': ('image.png', b'image', 'image/png')},
                               data={'project_id': 'p', 'usage_kind': 'generation_upload'})).json()['data']
    foreign = (await client.post('/files/upload', files={'file': ('foreign.png', b'image', 'image/png')},
                                 data={'project_id': 'other', 'usage_kind': 'generation_upload'})).json()['data']
    canvas = (await seed_scene_canvas(client, '/canvases/p', json={'name': '图片'})).json()['data']
    url = canvas_url(f"/canvases/p/{canvas['id']}")
    document = {**canvas['document'], 'cards': [{'id': 'image', 'type': 'content.image', 'file_id': image['id']}]}
    assert (await client.put(url, json={'request_id': 'valid', 'expected_revision': 0, 'document': document})).status_code == 200
    for index, (file_id, card_type) in enumerate([('missing', 'content.image'), (foreign['id'], 'content.image'), (image['id'], 'content.video')]):
        invalid = {**document, 'cards': [{'id': 'other-card', 'type': card_type, 'file_id': file_id}]}
        response = await client.put(url, json={'request_id': f'invalid-{index}', 'expected_revision': 1, 'document': invalid})
        assert response.status_code == 422, response.text
        assert response.json()['detail']['code'] == 'INVALID_MEDIA_FILE'
    reopened = (await client.get(url)).json()['data']
    assert reopened['revision'] == 1
    assert reopened['document']['cards'][0]['file_id'] == image['id']
    detail = (await client.get(f"/files/{image['id']}")).json()['data']
    assert {usage['usage_kind'] for usage in detail['usages']} == {'generation_upload', 'canvas_content'}


@pytest.mark.asyncio
@pytest.mark.parametrize('extension,mime,modality', [('png', 'image/png', 'image'), ('mp4', 'video/mp4', 'video'), ('wav', 'audio/wav', 'audio')])
async def test_each_media_content_can_replace_clear_and_save_during_upload_without_losing_file_protection(canvas_client, extension, mime, modality):
    client = canvas_client
    files = []
    for index in range(2):
        response = await client.post('/files/upload', files={'file': (f'file{index}.{extension}', b'content', mime)},
                                     data={'project_id': 'p', 'usage_kind': 'generation_upload'})
        assert response.status_code == 201
        files.append(response.json()['data']['id'])
    canvas = (await seed_scene_canvas(client, '/canvases/p', json={'name': modality})).json()['data']
    url = canvas_url(f"/canvases/p/{canvas['id']}")
    document = canvas['document']
    for revision, (file_id, uploading) in enumerate([(files[0], False), (files[0], True), (files[1], False), (None, False)]):
        document['cards'] = [{'id': 'stable-source', 'type': f'content.{modality}', 'file_id': file_id, 'uploading': uploading}]
        response = await client.put(url, json={'request_id': f'save-{revision}', 'expected_revision': revision, 'document': document})
        assert response.status_code == 200, response.text
        reopened = (await client.get(url)).json()['data']['document']['cards'][0]
        assert reopened['id'] == 'stable-source'
        assert reopened['file_id'] == file_id
        assert reopened['uploading'] == uploading
        usages = (await client.get(f'/files/{files[0]}')).json()['data']['usages']
        assert any(usage['usage_kind'] == 'canvas_content' for usage in usages) is (file_id == files[0])
    assert (await client.get('/files', params={**canvas_params('/files'), **({'project_id': 'p'})})).json()['data']['pagination']['total'] == 2


@pytest.mark.asyncio
async def test_upload_rejects_missing_project_before_retaining_file(canvas_client):
    response = await canvas_client.post('/files/upload', files={'file': ('audio.mp3', b'content', 'audio/mpeg')},
                                        data={'project_id': 'missing-project', 'usage_kind': 'generation_upload'})
    assert response.status_code == 404

@pytest.mark.asyncio
@pytest.mark.parametrize(('source_type', 'source_port', 'target_port', 'model_id', 'status'), [
    ('model.video', 'video', 'subject_video', 'canvas-video', 200),
    ('content.image', 'image', 'subject_image', 'canvas-text', 422),
])
async def test_new_candidate_during_video_model_switch(canvas_client, source_type, source_port, target_port, model_id, status):
    canvas = (await seed_scene_canvas(canvas_client, '/canvases/p', json={})).json()['data']
    base = canvas_url(f"/canvases/p/{canvas['id']}")
    doc = {**canvas['document'], 'cards': [{'id': 'a', 'type': source_type},
                                        {'id': 'm', 'type': 'model.video', 'model_id': None}]}
    assert (await canvas_client.put(base, json={'request_id': 'before', 'expected_revision': 0, 'document': doc})).status_code == 200
    doc['cards'][1]['model_id'] = model_id
    doc['edges'] = [{'id': 'e', 'source_card': 'a', 'source_port': source_port, 'target_card': 'm', 'target_port': target_port}]
    doc['input_order'] = {'m': {target_port: ['e']}}
    response = await canvas_client.put(base, json={'request_id': 'switch', 'expected_revision': 1, 'document': doc})
    assert response.status_code == status, response.text
    reopened = (await canvas_client.get(base)).json()['data']['document']
    if status == 422:
        assert response.json()['detail']['code'] == 'UNSUPPORTED_INPUT'
        assert reopened['edges'] == []
    else:
        assert reopened['input_order']['m'][target_port] == ['e']


@pytest.mark.asyncio
async def test_reference_protects_disconnect_but_final_document_cleanup_saves_once(canvas_client):
    client = canvas_client
    canvas = (await seed_scene_canvas(client, '/canvases/p', json={})).json()['data']
    doc = canvas['document']
    reference = {'id': 'ref', 'kind': 'reference', 'source': {'canvas_id': canvas['id'], 'card_id': 'source', 'port_id': 'text', 'position': 0}}
    doc['cards'] = [{'id': 'source', 'type': 'content.text', 'text': 'actual'}, {'id': 'receiver', 'type': 'model.text', 'prompt': {'segments': [reference]}}]
    doc['edges'] = [{'id': 'edge', 'source_card': 'source', 'source_port': 'text', 'target_card': 'receiver', 'target_port': 'text'}]
    doc['input_order'] = {'receiver': {'text': ['edge']}}
    url = canvas_url(f"/canvases/p/{canvas['id']}")
    assert (await client.put(url, json={'request_id': 'initial', 'expected_revision': 0, 'document': bind_document_prompts(doc)})).status_code == 200
    doc['edges'] = []
    doc['input_order'] = {}
    blocked = await client.put(url, json={'request_id': 'blocked', 'expected_revision': 1, 'document': bind_document_prompts(doc)})
    assert blocked.status_code == 422
    assert blocked.json()['detail']['code'] == 'REFERENCE_IN_USE'
    doc['cards'][1]['prompt']['segments'] = []
    doc['cards'][1]['input_bindings'] = []
    assert (await client.put(url, json={'request_id': 'clean', 'expected_revision': 1, 'document': bind_document_prompts(doc)})).status_code == 200

@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler'], indirect=True)
async def test_real_app_handler_preserves_located_canvas_diagnostic_envelope(canvas_client):
    canvas = (await seed_scene_canvas(canvas_client, '/api/v1/studio/generation-canvases/p', json={})).json()['data']
    base = canvas_url(f"/api/v1/studio/generation-canvases/p/{canvas['id']}")
    response = await canvas_client.put(base, json={'request_id': 'bad-order', 'expected_revision': 0,
        'document': {**canvas['document'], 'input_order': {'absent': {'text': ['missing']}}}})
    assert response.status_code == 422
    body = response.json()
    assert body['code'] == 422 and body['message'] == '输入顺序必须完整且仅包含本目标端口连接'
    assert body['data'] == {'code': 'INVALID_INPUT_ORDER', 'severity': 'error',
        'message': '输入顺序必须完整且仅包含本目标端口连接',
        'target': {'card_id': 'absent', 'port_id': 'text'}, 'blocks': ['save']}
    assert body['meta'] is None
    conflict = await canvas_client.put(base, json={'request_id': 'stale', 'expected_revision': 5, 'document': canvas['document']})
    assert conflict.status_code == 409 and conflict.json()['data']['code'] == 'REVISION_CONFLICT'
    # 普通 API 异常保留原有统一封套，不扩大诊断协议影响范围。
    missing = await canvas_client.get(canvas_url('/api/v1/studio/generation-canvases/other/missing'))
    assert missing.json() == {'code': 404, 'message': 'Canvas not found', 'data': None, 'meta': None}

@pytest.mark.asyncio
@pytest.mark.parametrize('canvas_client', ['app-handler'], indirect=True)
async def test_real_http_compile_preserves_mapping_and_locates_disconnect(canvas_client):
    client = canvas_client
    canvas = (await seed_scene_canvas(client, '/api/v1/studio/generation-canvases/p', json={})).json()['data']
    ref = {'id': 'reference', 'kind': 'reference', 'source': {'canvas_id': canvas['id'], 'card_id': 'source', 'port_id': 'text', 'position': 0}}
    doc = {**canvas['document'], 'cards': [{'id': 'source', 'type': 'content.text', 'text': 'literal @图片1'},
           {'id': 'model', 'type': 'model.text', 'model_id': 'canvas-text', 'prompt': {'segments': [ref]}}],
           'edges': [{'id': 'edge', 'source_card': 'source', 'source_port': 'text', 'target_card': 'model', 'target_port': 'text'}],
           'input_order': {'model': {'text': ['edge']}}}
    url = canvas_url(f"/api/v1/studio/generation-canvases/p/{canvas['id']}")
    assert (await client.put(url, json={'request_id': 'seed', 'expected_revision': 0, 'document': bind_document_prompts(doc)})).status_code == 200
    compiled = (await client.get((url + f'/cards/model/compile'))).json()['data']
    assert compiled['revision'] == 1
    assert compiled['text'] == 'literal @图片1' and compiled['can_run']
    assert compiled['mapping'] == [{'token': '@文本1', 'source': doc['cards'][1]['input_bindings'][0]['source'], 'media_position': None}]
    doc['edges'] = []
    doc['input_order'] = {}
    blocked = await client.put(url, json={'request_id': 'disconnect', 'expected_revision': 1, 'document': bind_document_prompts(doc)})
    assert blocked.json()['data']['target'] == {'card_id': 'model', 'segment_id': 'reference', 'path': ['prompt', 'segments', 'reference']}
    assert blocked.json()['data']['blocks'] == ['save']
    doc['cards'][1]['prompt']['segments'] = []
    doc['cards'][1]['input_bindings'] = []
    assert (await client.put(url, json={'request_id': 'clear-and-disconnect', 'expected_revision': 1, 'document': bind_document_prompts(doc)})).status_code == 200

@pytest.mark.asyncio
async def test_duplicate_prompt_segment_identity_cannot_save(canvas_client):
    canvas = (await seed_scene_canvas(canvas_client, '/canvases/p', json={})).json()['data']
    doc = {**canvas['document'], 'cards': [{'id': 'model', 'type': 'model.text', 'prompt': {'segments': [
        {'id': 'same', 'kind': 'text', 'text': 'first'}, {'id': 'same', 'kind': 'text', 'text': 'second'}]}}]}
    response = await canvas_client.put(canvas_url(f"/canvases/p/{canvas['id']}"), json={'request_id': 'duplicate', 'expected_revision': 0, 'document': doc})
    assert response.status_code == 422


@pytest.mark.asyncio
async def test_creative_basis_is_saved_and_exposes_only_its_declared_text(canvas_client):
    """创作依据不依赖章节，直接出口与编译使用同一份已保存文本。"""
    client = canvas_client
    canvas = (await seed_scene_canvas(client, '/canvases/p', json={'name': '创作依据'})).json()['data']
    document = canvas['document']
    document['cards'] = [
        {'id': 'basis', 'type': 'content.basis', 'text': '张三望向门口',
         'source_locator': '用户导入的段落', 'selection_start': 2, 'selection_end': 9},
        {'id': 'model', 'type': 'model.text'},
    ]
    document['edges'] = [{'id': 'edge', 'source_card': 'basis', 'source_port': 'text',
                          'target_card': 'model', 'target_port': 'text'}]
    document['input_order'] = {'model': {'text': ['edge']}}
    saved = await client.put(canvas_url(f"/canvases/p/{canvas['id']}"), json={
        'request_id': 'save-basis', 'expected_revision': 0, 'document': document})
    assert saved.status_code == 200, saved.text
    reopened = (await client.get(canvas_url(f"/canvases/p/{canvas['id']}"))).json()['data']
    assert reopened['document']['cards'][0]['source_locator'] == '用户导入的段落'
    outputs = await client.get(canvas_url(f"/canvases/p/{canvas['id']}/cards/basis/outputs"))
    assert outputs.status_code == 200, outputs.text
    result = outputs.json()['data']
    assert result['revision'] == 1
    assert result['outputs'][0]['payload'] == {'kind': 'basis', 'text': '张三望向门口', 'source_locator': '用户导入的段落', 'selection_start': 2, 'selection_end': 9}
    assert result['outputs'][0]['source']['port_id'] == 'text'
    candidates = await client.get(canvas_url(f"/canvases/p/{canvas['id']}/cards/model/outputs"))
    assert candidates.json()['data']['candidates'][0]['payload']['text'] == '张三望向门口'
    compiled = (await client.get(canvas_url(f"/canvases/p/{canvas['id']}/cards/model/compile"))).json()['data']
    assert compiled['text'] == ''
    assert compiled['used'] == []


@pytest.mark.asyncio
@pytest.mark.parametrize('prompt_owned', [None, True, False])
async def test_input_binding_owns_source_and_prompt_only_references_binding(canvas_client, prompt_owned):
    """提示词与选择区共享同一采用记录，不再保存第二份来源。"""
    client = canvas_client
    canvas = (await seed_scene_canvas(client, '/canvases/p', json={'name': '统一采用'})).json()['data']
    document = canvas['document']
    source = {'canvas_id': canvas['id'], 'card_id': 'text', 'port_id': 'text', 'position': 0}
    document['cards'] = [
        {'id': 'text', 'type': 'content.text', 'text': '直接上游正文'},
        {'id': 'model', 'type': 'model.text',
         'input_bindings': [{'id': 'selected-text', 'source': source, 'input_port': 'text', **({'prompt_owned': prompt_owned} if prompt_owned is not None else {})}],
         'prompt': {'segments': [{'id': 'mention', 'kind': 'reference', 'binding_id': 'selected-text'}]}},
    ]
    document['edges'] = [{'id': 'edge', 'source_card': 'text', 'source_port': 'text',
                          'target_card': 'model', 'target_port': 'text'}]
    document['input_order'] = {'model': {'text': ['edge']}}
    saved = await client.put(canvas_url(f"/canvases/p/{canvas['id']}"), json={
        'request_id': 'save-binding', 'expected_revision': 0, 'document': document})
    assert saved.status_code == 200, saved.text
    reopened = (await client.get(canvas_url(f"/canvases/p/{canvas['id']}"))).json()['data']
    model = reopened['document']['cards'][1]
    assert model['input_bindings'][0]['source'] == source
    assert model['input_bindings'][0].get('prompt_owned') is prompt_owned
    assert ('prompt_owned' in model['input_bindings'][0]) == (prompt_owned is not None)
    assert model['prompt']['segments'][0] == {'id': 'mention', 'kind': 'reference', 'binding_id': 'selected-text'}
    compiled = (await client.get(canvas_url(f"/canvases/p/{canvas['id']}/cards/model/compile"))).json()['data']
    assert compiled['text'] == '直接上游正文'
    assert compiled['used'][0]['source'] == source
    # 正文删掉最后一处引用时，遗留采用记录不能把文本重新追加。
    model['prompt']['segments'] = [{'id': 'fixed', 'kind': 'text', 'text': '人工保留'}]
    document['cards'][1] = model
    saved = await client.put(canvas_url(f"/canvases/p/{canvas['id']}"), json={
        'request_id': 'remove-binding', 'expected_revision': 1, 'document': document})
    assert saved.status_code == 200, saved.text
    compiled = (await client.get(canvas_url(f"/canvases/p/{canvas['id']}/cards/model/compile"))).json()['data']
    assert compiled['text'] == '人工保留'
    assert compiled['used'] == []
    assert compiled['mapping'] == []
    reopened = (await client.get(canvas_url(f"/canvases/p/{canvas['id']}"))).json()['data']['document']
    assert reopened['cards'][1]['input_bindings'] == []
    assert reopened['edges'][0]['id'] == 'edge'


@pytest.mark.asyncio
@pytest.mark.parametrize('source_card', [
    {'type': 'content.character', 'name': '林雪', 'object_id': 'lin', 'text': '红衣'},
    {'type': 'content.basis', 'text': '不作为请求'},
    {'type': 'model.text'},
])
async def test_unreferenced_text_binding_is_only_a_candidate(canvas_client, source_card):
    canvas = (await canvas_client.post('/canvases', json={})).json()['data']
    url = f"/canvases/{canvas['id']}"
    doc = canvas['document']
    doc['cards'] = [{'id': 'source', **source_card}, {'id': 'm', 'type': 'model.text', 'model_id': 'canvas-text',
        'prompt': {'segments': [{'id': 'p', 'kind': 'text', 'text': '保留正文'}]},
        'input_bindings': [{'id': 'unused', 'input_port': 'text', 'source': {
            'canvas_id': canvas['id'], 'card_id': 'source', 'port_id': 'text', 'position': 0}}]}]
    doc['edges'] = [{'id': 'e', 'source_card': 'source', 'source_port': 'text', 'target_card': 'm', 'target_port': 'text'}]
    doc['input_order'] = {'m': {'text': ['e']}}
    (await canvas_client.put(url, json={'request_id': 'save', 'expected_revision': 0, 'document': doc})).raise_for_status()
    compiled = (await canvas_client.get(url + '/cards/m/compile')).json()['data']
    assert compiled['text'] == '保留正文'
    assert compiled['used'] == []
    assert compiled['can_run']


@pytest.mark.asyncio
@pytest.mark.parametrize('kind', ['text', 'image', 'video'])
async def test_chapter_positioned_text_uses_each_reference_and_ignores_orphan_binding(canvas_client, kind):
    client = canvas_client
    (await client.post('/chapters', json={'id': 'ch', 'project_id': 'p', 'title': '雨', 'index': 1,
                                         'raw_text': '她举起伞。'})).raise_for_status()
    canvas = (await client.post('/chapters/ch/canvases', params={'project_id': 'p', 'request_id': '11111111-1111-4111-a111-111111111111'})).raise_for_status().json()['data']
    url = canvas_url(f"/canvases/p/{canvas['id']}")
    doc = canvas['document']
    target = {'id': 'm', 'type': f'model.{kind}', 'model_id': f'canvas-{kind}', 'input_bindings': [
        {'id': 'quote', 'input_port': 'text', 'source': {'canvas_id': canvas['id'], 'card_id': 'note',
                                                         'port_id': 'text', 'position': 0}}]}
    doc['cards'].extend([{'id': 'note', 'type': 'content.text', 'text': '雨声'}, target])
    doc['edges'] = [{'id': 'e', 'source_card': 'note', 'source_port': 'text', 'target_card': 'm', 'target_port': 'text'}]
    doc['input_order'] = {'m': {'text': ['e']}}
    ref = {'id': 'ref', 'kind': 'reference', 'binding_id': 'quote'}
    body = {'id': 'body', 'kind': 'text', 'text': '停顿'}
    for revision, (segments, expected) in enumerate([
        ([ref, body, {**ref, 'id': 'again'}], '雨声停顿雨声'), ([body, ref], '停顿雨声'), ([body], '停顿'),
    ]):
        target['prompt'] = {'segments': segments}
        (await client.put(url, json={'request_id': f'save-{revision}', 'expected_revision': revision, 'document': doc})).raise_for_status()
        compiled = (await client.get(url + '/cards/m/compile')).raise_for_status().json()['data']
        assert compiled['text'] == expected

@pytest.mark.asyncio
async def test_legacy_document_version_is_rejected(canvas_client):
    client = canvas_client
    canvas = (await seed_scene_canvas(client, '/canvases/p', json={'name': '旧文档读取'})).json()['data']
    document = canvas['document']
    source = {'canvas_id': canvas['id'], 'card_id': 'text', 'port_id': 'text', 'position': 0}
    document.update(schema_version=1, cards=[{'id': 'text', 'type': 'content.text', 'text': '原始依据'},
        {'id': 'model', 'type': 'model.text', 'prompt': {'segments': [{'id': 'r', 'kind': 'reference', 'source': source}]}}],
        edges=[{'id': 'e', 'source_card': 'text', 'source_port': 'text', 'target_card': 'model', 'target_port': 'text'}],
        input_order={'model': {'text': ['e']}})
    response = await client.put(canvas_url(f"/canvases/p/{canvas['id']}"), json={'request_id': 'legacy', 'expected_revision': 0, 'document': document})
    assert response.status_code == 422, response.text


@pytest.mark.asyncio
@pytest.mark.parametrize('modality,extension,mime', [
    ('image', 'png', 'image/png'), ('video', 'mp4', 'video/mp4'), ('audio', 'wav', 'audio/wav'),
])
async def test_media_output_identity_survives_upload_and_file_replacement(canvas_client, modality, extension, mime):
    """上传中保留出口身份但不泄漏有效媒体；保存重开与替换不改输出位置。"""
    client = canvas_client
    files = []
    for index in range(2):
        uploaded = await client.post('/files/upload', files={'file': (f'media-{index}.{extension}', b'content', mime)},
                                     data={'project_id': 'p', 'usage_kind': 'generation_upload'})
        files.append(uploaded.json()['data']['id'])
    canvas = (await seed_scene_canvas(client, '/canvases/p', json={})).json()['data']
    url = canvas_url(f"/canvases/p/{canvas['id']}")
    source = {'canvas_id': canvas['id'], 'card_id': 'media', 'port_id': modality, 'position': 0}
    document = canvas['document']
    for revision, (file_id, uploading) in enumerate([(files[0], False), (files[0], True), (files[1], False)]):
        document['cards'] = [{'id': 'media', 'type': f'content.{modality}', 'file_id': file_id, 'uploading': uploading}]
        saved = await client.put(url, json={'request_id': f'media-{revision}', 'expected_revision': revision, 'document': document})
        assert saved.status_code == 200, saved.text
        reopened = (await client.get(url)).json()['data']['document']['cards'][0]
        assert reopened['file_id'] == file_id
        output = (await client.get(url + '/cards/media/outputs')).json()['data']['outputs'][0]
        assert output['source'] == source
        assert output['available'] is not uploading
        assert output['payload'] == (None if uploading else {'kind': modality, 'file_id': file_id})
        assert output['file_id'] == (None if uploading else file_id)
        assert (await client.delete(f'/files/{file_id}')).status_code == 409


@pytest.mark.asyncio
async def test_unavailable_saved_media_has_no_usable_output_and_locates_adopted_reference(canvas_client, canvas_file_store):
    from app.models.studio import FileItem
    from app.services.task_service import utcnow
    client = canvas_client
    uploaded = await client.post('/files/upload', files={'file': ('image.png', b'image', 'image/png')},
                                 data={'project_id': 'p', 'usage_kind': 'generation_upload'})
    file_id = uploaded.json()['data']['id']
    canvas = (await seed_scene_canvas(client, '/canvases/p', json={})).json()['data']
    url = canvas_url(f"/canvases/p/{canvas['id']}")
    source = {'canvas_id': canvas['id'], 'card_id': 'media', 'port_id': 'image', 'position': 0}
    document = canvas['document']
    document.update(cards=[{'id': 'media', 'type': 'content.image', 'file_id': file_id},
        {'id': 'model', 'type': 'model.image', 'input_bindings': [
            {'id': 'image-input', 'source': source, 'input_port': 'image'}]}],
        edges=[{'id': 'edge', 'source_card': 'media', 'source_port': 'image', 'target_card': 'model', 'target_port': 'image'}],
        input_order={'model': {'image': ['edge']}})
    assert (await client.put(url, json={'request_id': 'save', 'expected_revision': 0, 'document': document})).status_code == 200
    # 模拟外部文件库后来撤回文件，不能绕过正常 HTTP 删除保护来制造有效输出。
    async with canvas_file_store['sessions'].begin() as db:
        file = await db.get(FileItem, file_id)
        file.delete_requested_at = utcnow()
    output = (await client.get(url + '/cards/media/outputs')).json()['data']['outputs'][0]
    assert output['source'] == source and not output['available']
    assert output['payload'] is None and output['file_id'] is None
    compiled = (await client.get(url + '/cards/model/compile')).json()['data']
    assert not compiled['can_run'] and compiled['media'] == []
    diagnostic = next(item for item in compiled['diagnostics'] if item['code'] == 'OUTPUT_MISSING')
    assert diagnostic['target']['card_id'] == 'model'
    assert diagnostic['target']['path'] == ['input_bindings', 'image-input']


@pytest.mark.asyncio
async def test_video_candidate_ports_remain_available_when_only_declarations_are_restrictive(canvas_client):
    from app.dependencies import get_db
    from app.models.llm import Model, Provider

    async for db in canvas_client._transport.app.dependency_overrides[get_db]():
        (await db.get(Provider, 'canvas-provider')).provider_key = 'vidu'
        model = await db.get(Model, 'canvas-video')
        model.name = 'viduq2-pro'
        model.capability_profile = {'video_modes': {
            'first_last_frames': {'supported': False},
            'subject_reference': {'reference_kinds': ['image']},
        }}
        await db.commit()
    canvas = (await seed_scene_canvas(canvas_client, '/canvases/p', json={})).json()['data']
    response = await canvas_client.get(canvas_url(f"/canvases/p/{canvas['id']}/models/canvas-video/capability"))
    assert response.status_code == 200
    assert response.json()['data']['input_ports'] == ['text', 'first_frame', 'last_frame', 'key_frame', 'subject_image', 'subject_video']


@pytest.mark.asyncio
@pytest.mark.parametrize(('provider_name', 'model_name', 'ports'), [
    ('openai', 'sora-2', ['text', 'first_frame']),
    ('kling', ' Kling-3.0 ', ['text', 'first_frame', 'last_frame', 'subject_image']),
    ('kling', 'kling-3.0-turbo', ['text', 'first_frame']),
    ('kling', 'unknown', ['text']),
    ('vidu', 'viduq2-pro', ['text', 'first_frame', 'last_frame', 'key_frame', 'subject_image', 'subject_video']),
    ('vidu', 'unknown', ['text']),
    ('volcengine', 'unknown', ['text']),
])
async def test_video_usage_capability_keeps_canvas_policy(canvas_client, provider_name, model_name, ports):
    from app.models.llm import Model, Provider
    from app.dependencies import get_db
    from app.core.integrations.video_capabilities import VideoModelCapability, register_video_model_capability, clear_video_model_capability_overrides
    register_video_model_capability(provider=provider_name, model_prefix=model_name.strip(), capability=VideoModelCapability(
        supports_subject_image_reference=True, supports_subject_video_reference=True,
        supports_subject_reference_with_frame_reference=True))
    try:
        async for db in canvas_client._transport.app.dependency_overrides[get_db]():
            (await db.get(Provider, 'canvas-provider')).provider_key = provider_name
            (await db.get(Model, 'canvas-video')).name = model_name
            await db.commit()
        canvas = (await seed_scene_canvas(canvas_client, '/canvases/p', json={})).json()['data']
        response = await canvas_client.get(canvas_url(f"/canvases/p/{canvas['id']}/models/canvas-video/capability"))
        assert response.status_code == 200
        actual = response.json()['data']
        assert actual['input_ports'] == ports
        assert actual['supports_subject_reference_with_frame_reference'] is False
    finally:
        clear_video_model_capability_overrides(provider=provider_name)


@pytest_asyncio.fixture
async def scene_canvas_path(canvas_client, canvas_file_store):
    """Seed two confirmed scenes; all canvas operations use public routes."""
    from hashlib import sha256
    from app.models.directing import Sequence
    from app.models.studio import Chapter

    chapter_text = '序。🌱门打开。灯亮了。'
    async with canvas_file_store['sessions'].begin() as db:
        db.add(Chapter(id='chapter', project_id='p', index=0, title='第一章', raw_text=chapter_text))
        await db.flush()
        source = {'kind': 'chapter', 'reference': 'chapter', 'version': sha256(chapter_text.encode()).hexdigest()}
        db.add_all([
            Sequence(id='scene-a', chapter_id='chapter', position=0, title='开门', source=source,
                     source_start=2, source_end=8, source_text='🌱门打开。灯'),
            Sequence(id='scene-b', chapter_id='chapter', position=1, title='亮灯', source=source,
                     source_start=8, source_end=11, source_text='亮了。'),
        ])
    return '/projects/p/directing/chapters/chapter/sequences/scene-a/canvases'


@pytest.mark.asyncio
async def test_scene_canvases_open_through_both_entries_and_keep_independent_identity(canvas_client, scene_canvas_path):
    first = await canvas_client.post(scene_canvas_path, json={})
    assert first.status_code == 200, first.text
    first = first.json()['data']
    assert first['document']['name'].startswith('分镜画布-')
    assert [(card['type'], card['text']) for card in first['document']['cards']] == [('content.basis', '🌱门打开。灯')]
    second = (await canvas_client.post(scene_canvas_path, json={'name': '我的分镜'})).json()['data']
    assert second['id'] != first['id']
    assert second['document']['name'] == '我的分镜'
    project_canvas = (await canvas_client.get(canvas_url(f"/canvases/p/{first['id']}"))).json()['data']
    assert project_canvas == first
    assert project_canvas['scene'] == {'chapter_id': 'chapter', 'sequence_id': 'scene-a', 'is_current': True}
    scene = (await canvas_client.get(scene_canvas_path)).json()['data']
    assert {canvas['id'] for canvas in scene['canvases']} == {first['id'], second['id']}
    other_scene = (await canvas_client.get(scene_canvas_path.replace('scene-a', 'scene-b'))).json()['data']
    assert other_scene['canvases'] == []
    assert (await canvas_client.get(scene_canvas_path.replace('/p/', '/other/'))).status_code == 404
    assert (await canvas_client.post(scene_canvas_path.replace('/chapter/', '/wrong/'), json={})).status_code == 404


@pytest.mark.asyncio
async def test_candidate_discovery_is_scoped_to_the_verified_canvas(canvas_client, scene_canvas_path):
    canvas = (await canvas_client.post(scene_canvas_path, json={})).json()['data']
    path = append_canvas_path(scene_canvas_path, f"/{canvas['id']}/storyboards/candidate")
    response = await canvas_client.get(path)
    assert response.status_code == 200 and response.json()['data'] is None
    assert (await canvas_client.get(path, params={**canvas_params(path), **({'task_id': 'missing'})})).status_code == 404
    assert (await canvas_client.get(path.replace('scene-a', 'scene-b'))).status_code == 404
    assert (await canvas_client.get(path.replace('/p/', '/other/'))).status_code == 404
    free_canvas = (await seed_scene_canvas(canvas_client, '/canvases/p', json={})).json()['data']
    assert (await canvas_client.get(path.replace(canvas['id'], free_canvas['id']))).status_code == 404


@pytest.mark.asyncio
async def test_historical_scene_canvas_still_saves_but_cannot_reextract(canvas_client, scene_canvas_path, canvas_file_store):
    from app.models.llm import Provider
    async with canvas_file_store['sessions'].begin() as db:
        (await db.get(Provider, 'canvas-provider')).api_key = 'test'
    canvas = (await canvas_client.post(scene_canvas_path, json={})).json()['data']
    chapter_path = '/projects/p/directing/chapters/chapter'
    chapter = (await canvas_client.get(chapter_path)).json()['data']
    first, second = chapter['sequences']
    draft = {'source_version': chapter['source_version'],
        'baseline': [{'sequence_id': row['id'], 'version': row['version']} for row in (first, second)],
        'members': [{'key': 'second', 'sequence_id': second['id'], 'title': second['title'], 'span': second['span']}],
        'lineage': [{'sequence_id': first['id'], 'target_keys': []},
                    {'sequence_id': second['id'], 'target_keys': ['second']}],
        'exited_sequence_ids': [first['id']]}
    preview = await canvas_client.post(chapter_path + '/division/preview', json=draft)
    assert preview.status_code == 200, preview.text
    saved = await canvas_client.put(chapter_path + '/division', json={'request_id': 'retire', 'draft': draft,
        'preview_token': preview.json()['data']['preview_token'], 'identity_changes_confirmed': True})
    assert saved.status_code == 200, saved.text
    path = canvas_url(f"/canvases/p/{canvas['id']}")
    archived = (await canvas_client.get(path)).json()['data']
    assert archived['scene']['is_current'] is False
    assert archived['document'] == canvas['document']
    result = await canvas_client.post(append_canvas_path(scene_canvas_path, f"/{canvas['id']}/storyboards"), json={
        'request_id': 'old-scene', 'text_model_id': 'canvas-text', 'mode': 'faithful',
    })
    assert result.status_code == 409, result.text
    edited = {**archived['document'], 'name': '历史场次仍可编辑'}
    result = await canvas_client.put(path, json={'request_id': 'manual-edit', 'expected_revision': 0, 'document': edited})
    assert result.status_code == 200, result.text
    assert (await canvas_client.get(path)).json()['data']['document'] == edited


@pytest.mark.asyncio
@pytest.mark.parametrize('invalid', ['', '  \t', '长' * 256])
async def test_scene_canvas_rejects_blank_or_long_saved_name(canvas_client, scene_canvas_path, invalid):
    created = (await canvas_client.post(scene_canvas_path, json={'name': '旧名称'})).json()['data']
    path = canvas_url(f"/canvases/p/{created['id']}")
    response = await canvas_client.put(path, json={'request_id': 'invalid-name', 'expected_revision': created['revision'],
        'document': {**created['document'], 'name': invalid}})
    assert response.status_code == 422, response.text
    assert (await canvas_client.get(path)).json()['data'] == created


@pytest.mark.asyncio
@pytest.mark.parametrize('alteration', ['text', 'locator', 'marker', 'card', 'identity'])
async def test_fixed_scene_source_survives_ordinary_canvas_save(canvas_client, scene_canvas_path, alteration):
    canvas = (await canvas_client.post(scene_canvas_path, json={})).json()['data']
    path = canvas_url(f"/canvases/p/{canvas['id']}")
    document = (await canvas_client.get(path)).json()['data']['document']
    if alteration == 'text':
        document['cards'][0]['text'] = '替换原文'
    elif alteration == 'locator':
        document['cards'][0]['selection_start'] = 3
    elif alteration == 'marker':
        document.pop('fixed_source')
    elif alteration == 'card':
        document['cards'].clear()
    else:
        document['cards'][0]['id'] = 'new-basis'
        document['fixed_source']['card_id'] = 'new-basis'
    response = await canvas_client.put(path, json={'request_id': 'rewrite', 'expected_revision': 0, 'document': document})
    assert response.status_code == 422, response.text
    assert response.json()['detail']['code'] == 'FIXED_SOURCE_IMMUTABLE'
    assert (await canvas_client.get(path)).json()['data'] == canvas


@pytest.mark.asyncio
async def test_scene_source_change_warns_without_altering_saved_canvas(canvas_client, scene_canvas_path):
    canvas = (await canvas_client.post(scene_canvas_path, json={})).json()['data']
    assert canvas['source_changed'] is False
    updated = await save_chapter(canvas_client, '/chapters/chapter', json={'raw_text': '序。🌱门未打开。'})
    assert updated.status_code == 200, updated.text
    data = (await canvas_client.get(scene_canvas_path)).json()['data']
    assert data['sequence']['source_changed']
    assert data['canvases'][0]['source_changed']
    reopened = (await canvas_client.get(canvas_url(f"/canvases/p/{canvas['id']}"))).json()['data']
    assert reopened['source_changed']
    assert reopened['document'] == canvas['document']
    assert reopened['revision'] == canvas['revision']


@pytest.mark.asyncio
async def test_canvas_event_connection_checks_scope_before_starting_stream(canvas_client):
    free = (await canvas_client.post('/canvases', json={'name': '自由画布'})).json()['data']
    scene = (await seed_scene_canvas(canvas_client, '/canvases/p', json={'name': '分镜画布'})).json()['data']
    for canvas, project_id in ((free, ''), (scene, 'p')):
        path = f'/canvases/{canvas["id"]}/events'
        response = await canvas_client.get(path + '/connection', params={'project_id': project_id})
        assert response.status_code == 200
        expected_suffix = f'?project_id={project_id}' if project_id else ''
        assert response.json()['data']['url'].endswith(f'/{canvas["id"]}/events{expected_suffix}')
    for canvas_id, project_id in ((free['id'], 'p'), (scene['id'], ''), (scene['id'], 'other'), ('missing', 'p')):
        path = f'/canvases/{canvas_id}/events'
        for suffix in ('/connection', ''):
            response = await asyncio.wait_for(
                canvas_client.get(path + suffix, params={'project_id': project_id}), timeout=2,
            )
            assert response.status_code == 404


@pytest.mark.asyncio
async def test_display_title_preserves_character_name(canvas_client):
    from uuid import uuid4
    canvas_id = str(uuid4())
    draft = f'/canvases/drafts/{canvas_id}'
    document = (await canvas_client.get(draft)).json()['data']['document']
    document['cards'] = [{'id': 'person', 'type': 'content.character', 'name': '小雪'}]
    document['display_titles'] = {'card:person': '雨夜近景'}
    saved = await canvas_client.put(draft, json={'expected_revision': 0, 'request_id': 'rename', 'document': document})
    assert saved.status_code == 200, saved.text
    loaded = (await canvas_client.get(f'/canvases/{canvas_id}')).json()['data']['document']
    assert loaded['cards'][0]['name'] == '小雪'
    assert loaded['display_titles'] == {'card:person': '雨夜近景'}


@pytest.mark.asyncio
async def test_rename_fixed_source_keeps_evidence(canvas_client, scene_canvas_path):
    canvas = (await canvas_client.post(scene_canvas_path, json={})).json()['data']
    path = canvas_url(f"/canvases/p/{canvas['id']}")
    document = (await canvas_client.get(path)).json()['data']['document']
    titles = {f"card:{document['fixed_source']['card_id']}": '场次依据'}
    saved = await canvas_client.put(path, json={'request_id': 'rename-source', 'expected_revision': 0,
                                               'document': {**document, 'display_titles': titles}})
    assert saved.status_code == 200, saved.text
    loaded = (await canvas_client.get(path)).json()['data']['document']
    assert loaded.pop('display_titles') == titles
    assert loaded == document


@pytest.mark.asyncio
async def test_model_options_filter_before_paging_and_resolve_unlisted_models_by_id(canvas_client, canvas_file_store):
    from app.models.llm import Model, Provider

    async with canvas_file_store['sessions'].begin() as db:
        db.add_all([
            Provider(tenant_id='default', id='selectable', provider_key='vidu', name='已配置', base_url='https://vidu.example.test', api_key='fixture'),
            Provider(tenant_id='default', id='disabled', provider_key='vidu', name='已停用', base_url='https://vidu.example.test', api_key='fixture',
                     status='disabled'),
            Provider(tenant_id='default', id='openai', provider_key='openai', name='OpenAI fixture', base_url='https://openai.example.test', api_key='fixture'),
        ])
        await db.flush()
        db.add_all([
            Model(id='disabled-early', name='viduq2-pro-disabled', category='video', provider_id='disabled'),
            Model(id='openai-only-first', name='sora-2', category='video', provider_id='openai'),
            Model(id='text-only', name='viduq2-pro-a', category='video', provider_id='selectable',
                  capability_profile={'video_modes': {'first_last_frames': {'supported': False}}}),
            Model(id='first', name='viduq2-pro-b', category='video', provider_id='selectable'),
            Model(id='later', name='viduq2-pro-c', category='video', provider_id='selectable', description='后页标记'),
            Model(id='cannot-run', name='viduq2-pro-d', category='video', provider_id='selectable',
                  capability_profile={'remote_task': False}),
        ])

    path = '/canvases/model-options'
    params = {'category': 'video', 'purpose': 'first_last_frames', 'page_size': 1}
    response = await canvas_client.get(path, params=params)
    assert response.status_code == 200, response.text
    first = response.json()['data']
    assert first['items'] == [{'id': 'first', 'name': 'viduq2-pro-b'}]
    assert first['next_cursor']
    second = (await canvas_client.get(path, params={**params, 'cursor': first['next_cursor']})).json()['data']
    assert second['items'] == [{'id': 'later', 'name': 'viduq2-pro-c'}]
    assert second['next_cursor'] is None
    searched = (await canvas_client.get(path, params={**params, 'q': '后页标记'})).json()['data']
    assert searched['items'] == second['items']

    general = (await canvas_client.get(path, params={'category': 'video'})).json()['data']
    assert {item['id'] for item in general['items']} == {'first', 'later', 'text-only', 'openai-only-first'}
    current = (await canvas_client.get('/canvases/models/later/capability')).json()['data']
    assert current['name'] == 'viduq2-pro-c' and current['unavailable_reason'] is None
    assert current['capability']['video_modes']['first_last_frames']['supported'] is True
    disabled = (await canvas_client.get('/canvases/models/disabled-early/capability')).json()['data']
    assert disabled['name'] == 'viduq2-pro-disabled' and disabled['unavailable_reason'] == 'provider_disabled'


@pytest.mark.asyncio
@pytest.mark.parametrize('kind', ['free', 'scene', 'chapter'])
async def test_standalone_shot_on_each_canvas(canvas_client, scene_canvas_path, kind):
    from uuid import uuid4
    if kind == 'chapter':
        created = await canvas_client.post('/chapters/chapter/canvases', params={'project_id': 'p', 'request_id': uuid4()})
    else:
        created = await canvas_client.post(scene_canvas_path if kind == 'scene' else '/canvases', json={})
    assert created.is_success, created.text
    canvas = created.json()['data']
    url = '/canvases/' + canvas['id'] if kind == 'free' else canvas_url('/canvases/p/' + canvas['id'])
    catalog = (await canvas_client.get(url + '/catalog')).json()['data']
    assert 'direction.shot' in {card['type'] for card in catalog['cards']}
    document = canvas['document']
    document['cards'].append({'id': 'idea', 'type': 'direction.shot'})
    saved = await canvas_client.put(url, json={'request_id': 'idea', 'expected_revision': canvas['revision'], 'document': document})
    assert saved.is_success, saved.text
    loaded = (await canvas_client.get(url)).json()['data']
    shot = loaded['document']['cards'][-1]
    assert shot['shot_id']
    shot['name'] = '手部特写'
    shot['visible_result'] = {'state': 'proposal', 'text': '握伞'}
    updated = await canvas_client.put(url, json={'request_id': 'edit', 'expected_revision': loaded['revision'],
                                                 'document': loaded['document']})
    assert updated.is_success, updated.text
    edited = (await canvas_client.get(url)).json()['data']['document']['cards'][-1]
    assert edited['shot_id'] == shot['shot_id'] and edited['visible_result']['text'] == '握伞'


@pytest.mark.asyncio
async def test_copied_shot_keeps_description_and_name_with_new_identity(canvas_client):
    canvas = (await canvas_client.post('/canvases', json={})).json()['data']
    url = '/canvases/' + canvas['id']
    document = canvas['document']
    document['cards'] = [{'id': identity, 'type': 'direction.shot', 'name': '转身',
                          'visible_result': {'state': 'proposal', 'text': '停步回头'}}
                         for identity in ('original', 'copy')]
    saved = await canvas_client.put(url, json={'request_id': 'copy', 'expected_revision': 0, 'document': document})
    assert saved.is_success, saved.text
    first, second = (await canvas_client.get(url)).json()['data']['document']['cards']
    assert first['shot_id'] != second['shot_id']
    assert first['visible_result']['text'] == second['visible_result']['text'] == '停步回头'
