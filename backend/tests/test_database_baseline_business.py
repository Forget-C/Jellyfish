"""Exercise current business APIs and the Worker after formal MySQL initialization."""

import asyncio
import base64
import json
from types import SimpleNamespace
from uuid import uuid4

import httpx
import pytest
import pytest_asyncio
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from tests.support.actor_photos import actor_photos
from app.core.contracts.directing.batch import BatchPrepare
from app.core.contracts.directing.workspace import AIRequest
from app.core.db import Base
from app.main import app
from app.services.directing.batch import BatchService
from app.services.directing.production import ProductionService
from app.task_worker import TaskWorker
from tests.test_generation_canvas_check_reference_media import solid_png
from tests.directing.samples import design_sample, plan_sample
from tests.services.test_task_mysql import isolated_database_url
from tests.test_generation_canvas_images import image_storage  # noqa: F401


STUDIO = '/api/v1/studio'
FILM = '/api/v1/film'
LLM = '/api/v1/llm'
STORY = '哥哥提出借钱，弟弟回避。两人回到屋里。'
IMAGE = solid_png((100, 160, 225))
VIDEO = b'generated video'


@pytest_asyncio.fixture(params=['sqlite', 'mysql'])
async def baseline_client(request, tmp_path, monkeypatch):
    if request.param == 'mysql':
        engine = create_async_engine(isolated_database_url(), isolation_level='READ COMMITTED')
    else:
        engine = create_async_engine(f'sqlite+aiosqlite:///{tmp_path}/business.db')
        async with engine.begin() as db:
            await db.run_sync(Base.metadata.create_all)
    sessions = async_sessionmaker(engine, expire_on_commit=False, autoflush=False)
    monkeypatch.setattr('app.dependencies.async_session_maker', sessions)
    try:
        async with app.router.lifespan_context(app):
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://test') as client:
                yield client, sessions
    finally:
        await engine.dispose()


async def data(response, status=200):
    """Keep HTTP failures legible at the action that caused them."""
    result = await response
    assert result.status_code == status, result.text
    return result.json()['data']


async def save_division(client, path, draft, request_id, *, identity_changes_confirmed=False):
    preview = await data(client.post(path + '/division/preview', json=draft))
    body = {'request_id': request_id, 'draft': draft, 'preview_token': preview['preview_token'],
            'identity_changes_confirmed': identity_changes_confirmed}
    saved = await data(client.put(path + '/division', json=body))
    assert await data(client.put(path + '/division', json=body)) == saved
    return saved['chapter']


async def restore_division(client, path):
    """Create a division, exit one scene, then recover the original identities."""
    chapter = await data(client.get(path))
    head = {'source_version': chapter['source_version'], 'baseline': [], 'lineage': [], 'exited_sequence_ids': []}
    split = STORY.index('。') + 1
    original = await save_division(client, path, {**head, 'members': [
        {'key': 'first', 'title': '桌边', 'span': {'start': 0, 'end': split}},
        {'key': 'second', 'title': '屋内', 'span': {'start': split, 'end': len(STORY)}},
    ]}, 'initial')
    first, second = original['sequences']
    version_id = original['current_version']['id']
    edited = await save_division(client, path, {**head,
        'baseline': [{'sequence_id': row['id'], 'version': row['version']} for row in (first, second)],
        'members': [{'key': 'first', 'sequence_id': first['id'], 'title': first['title'], 'span': first['span']}],
        'lineage': [{'sequence_id': first['id'], 'target_keys': ['first']},
                    {'sequence_id': second['id'], 'target_keys': []}],
        'exited_sequence_ids': [second['id']],
    }, 'exit', identity_changes_confirmed=True)
    historical = await data(client.get(path + '/division/versions/' + version_id))
    restored = await save_division(client, path, {**head,
        'source_revision_id': version_id,
        'baseline': [{'sequence_id': row['id'], 'version': row['version']} for row in edited['sequences']],
        'restored_baseline': historical['restored_baseline'],
        'members': [{'key': row['id'], 'sequence_id': row['id'], 'title': row['title'], 'span': row['span']}
                    for row in historical['chapter']['sequences']],
        'lineage': [{'sequence_id': first['id'], 'target_keys': [first['id']]}],
    }, 'restore', identity_changes_confirmed=True)
    assert [(row['id'], row['position']) for row in restored['sequences']] == [(first['id'], 0), (second['id'], 1)]
    assert (await data(client.get(path + '/division/history')))['total'] == 3
    return first['id']


async def finish_task(client, worker, task_id):
    """Drive normal Worker claiming/polling and observe the status API."""
    for _ in range(16):
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        result = await data(client.get(f'{FILM}/tasks/{task_id}/result'))
        assert result['status'] not in {'failed', 'cancelled'}, result
        if result['status'] == 'succeeded':
            return result
        await asyncio.sleep(.15)
    pytest.fail(f'Task did not finish: {result}')


def provider_response(request):
    if request.url.host == 'image.test':
        return httpx.Response(200, json={'data': [{'b64_json': base64.b64encode(IMAGE).decode()}]})
    if request.url.host == 'video.test':
        if request.method == 'POST':
            submitted = json.loads(request.content)
            assert submitted['ratio'] == '16:9'
            first_frame = next(item for item in submitted['content'] if item.get('role') == 'first_frame')
            assert first_frame['image_url']['url'] == 'data:image/png;base64,' + base64.b64encode(IMAGE).decode()
            return httpx.Response(200, json={'id': 'baseline-video'})
        return httpx.Response(200, json={'status': 'succeeded', 'content': {'video_url': 'https://media.test/take.mp4'}})
    assert request.url.host == 'media.test', request.url
    return httpx.Response(200, content=VIDEO, headers={'Content-Type': 'video/mp4'})


class DirectingModel:
    """Respond at the external model contract using the submitted review packet."""

    def __init__(self, **_kwargs):
        pass

    def invoke(self, messages):
        context = json.loads(messages[1].content)
        if 'packet' in context:
            result = context['packet']
            for row in result['rows']:
                row.update(verdict='pass', rationale='镜头动作和因果清晰')
        else:
            result = design_sample()
        return SimpleNamespace(content=json.dumps(result, ensure_ascii=False))


async def publish_actor(client, project_id, suffix, source_file_id):
    """Import an independent project actor and publish its main image."""
    actors = STUDIO + '/entities/actor'
    characters = STUDIO + '/entities/character'
    actor_id, character_id = 'actor-' + suffix, 'role-' + suffix
    await data(client.post(actors, json={'id': actor_id, 'name': f'弟弟 {suffix[:8]}'}), 201)
    denied = await client.post(f'{actors}/{actor_id}/images', json={'file_id': source_file_id, 'view_angle': 'FRONT'})
    assert denied.status_code == 403
    upload = await data(client.post(STUDIO + '/files/upload', files={'file': ('image.png', IMAGE, 'image/png')}), 201)
    source_file_id = upload['id']
    await data(client.post(f'{actors}/{actor_id}/images', json={'file_id': source_file_id, 'view_angle': 'FRONT'}), 201)
    imported_id = 'project-' + suffix
    source = {'id': imported_id, 'name': '项目演员', 'source_id': actor_id, 'project_id': project_id}
    assert (await client.post(characters + '/image-source', json=source)).status_code == 409
    source['expected_profile_images'] = await actor_photos(client, f'{actors}/{actor_id}')
    actor = await data(client.post(actors + '/image-source', json=source), 201)
    assert actor['origin'] == 'library' and actor['created_at']
    assert actor['visual_style'] is None and actor['style'] is None
    role = await data(client.post(characters, json={
        'id': character_id, 'project_id': project_id, 'name': '项目角色', 'default_actor_id': imported_id,
    }), 201)
    assert role['default_actor_id'] == imported_id
    assert not (await data(client.get(f'{characters}/{character_id}/images')))['items']
    primary = (await data(client.get(f'{actors}/{imported_id}/images')))['items'][0]
    assert primary['is_primary'] and primary['file_id'] != source_file_id
    published = await data(client.post(f'{actors}/{imported_id}/publish-to-library', json={
        'name': f'入库演员 {suffix[:8]}',
        'expected_profile_images': await actor_photos(client, f'{actors}/{imported_id}'),
    }), 201)
    assert published['origin'] == 'project' and published['created_at']
    assert (published['source_kind'], published['source_id']) == ('actor', imported_id)
    images = await data(client.get(f"{actors}/{published['id']}/images"))
    assert images['items'][0]['is_primary']
    assert images['items'][0]['file_id'] not in {primary['file_id'], source_file_id}
    return primary['file_id']


async def check_production(client, sessions, worker, project_id, sequence_id, text_id, video_id, reference_file_id):
    """Verify fixed production records, Worker delivery, and the current file API."""
    from tests.support.tenant import business_sessions
    sessions = await business_sessions(sessions.kw['bind'])
    text_request = AIRequest(model_id=text_id)
    async with sessions.begin() as db:
        design_job = await ProductionService(db, project_id).submit_ai(
            kind='directing_design', sequence_id=sequence_id, body=text_request)
    await finish_task(client, worker, design_job.id)
    async with sessions.begin() as db:
        production = ProductionService(db, project_id)
        design = await production.apply_design(sequence_id, design_job.id)
        assert design.payload['direction']['viewpoint']['text'] == '弟弟的反应'
        await production.confirm_revision(design.id, expected_version=design.version, actor_id='local-user')

        sample = plan_sample(design.id)
        unit = sample['units'][0]
        unit['coverage'] = unit['coverage'][:1]
        unit.update(model_id=video_id, duration_ms=5_000, references=[{
            'id': 'first-frame', 'file_id': reference_file_id, 'purpose': 'composition', 'media_kind': 'image',
            'participant_ids': [], 'ordinal': 0, 'input_role': 'first_frame',
            'source': {'kind': 'human', 'reference': 'author', 'version': '1'},
        }])
        sample['units'] = [unit]
        plan = await production.save_revision(sequence_id, kind='plan', payload=sample)
        await production.confirm_revision(plan.id, expected_version=plan.version, actor_id='local-user')
        prompt = await production.compile_unit(sequence_id, plan.id, unit['id'], request_id=f'compile-{plan.id}')
        review_job = await production.submit_review(sequence_id, prompt.id, text_request)
    await finish_task(client, worker, review_job.id)
    async with sessions.begin() as db:
        production = BatchService(db, project_id)
        review = await production.apply_review(sequence_id, review_job.id)
        assert review.confirmed_at and all(row['verdict'] == 'pass' for row in review.payload['rows'])
        batch = await production.prepare_batch(sequence_id, BatchPrepare(items=[
            {'prompt_revision_id': prompt.id, 'review_revision_id': review.id},
        ]))
        assert batch.items[0].status == 'ready', batch
    async with sessions.begin() as db:
        accepted = await BatchService(db, project_id).submit_batch(sequence_id, batch.id, expected_version=batch.version)
        task_id = accepted.items[0].task_id
    async with sessions.begin() as db:
        replay = await BatchService(db, project_id).submit_batch(sequence_id, batch.id, expected_version=batch.version)
        assert replay.items[0].task_id == task_id
    result = await finish_task(client, worker, task_id)
    async with sessions.begin() as db:
        production = BatchService(db, project_id)
        assert (await production.read_batch(sequence_id, batch.id)).items[0].status == 'succeeded'
        take = next(row for row in (await production.workspace(sequence_id)).takes if row.task_id == task_id)
        assert take.file_id == result['outputs'][0]['file_id']
    file_path = f'{STUDIO}/files/{take.file_id}'
    assert (await client.get(file_path + '/download')).content == VIDEO
    assert (await client.delete(file_path)).status_code == 409

    async with sessions.begin() as db:
        production = ProductionService(db, project_id)
        cut = await production.save_revision(sequence_id, kind='cut', payload={'items': [{
            'kind': 'media', 'id': 'clip', 'take_id': take.id, 'timeline_start_ms': 0,
            'media_range': {'source_in_ms': 0, 'source_out_ms': 1000},
        }]})
        await production.confirm_revision(cut.id, expected_version=cut.version, actor_id='local-user')
    async with sessions() as db:
        current = await ProductionService(db, project_id).active_cut(sequence_id)
        assert current.confirmed_at
        assert current.payload['items'][0]['take_id'] == take.id
    path = f'{STUDIO}/projects/{project_id}/directing/sequences/{sequence_id}'
    assert (await client.get(path + '/versions')).status_code == 404
    assert (await client.get(path + '/deliveries')).status_code == 404


@pytest.mark.asyncio
async def test_new_project_reads_current_canvas_assets_and_production(baseline_client, image_storage, monkeypatch):
    client, sessions = baseline_client
    suffix = uuid4().hex
    project_id, chapter_id = 'project-' + suffix, 'chapter-' + suffix
    text_id, image_id, video_id = ('text-' + suffix, 'image-' + suffix, 'video-' + suffix)
    for provider_id, name, host in ((image_id, 'openai', 'image.test'), (video_id, 'volcengine', 'video.test')):
        await data(client.post(LLM + '/providers', json={
            'id': provider_id, 'provider_key': name, 'name': provider_id, 'base_url': f'https://{host}/v1', 'api_key': 'stub', 'status': 'active',
        }), 201)
    for model_id, name, category, provider_id in (
        (text_id, 'baseline-text', 'text', image_id),
        (image_id, 'baseline-image', 'image', image_id),
        (video_id, 'doubao-seedance', 'video', video_id),
    ):
        await data(client.post(LLM + '/models', json={
            'id': model_id, 'name': name, 'category': category, 'provider_id': provider_id,
        }), 201)
    monkeypatch.setattr('app.task_worker.build_langchain_chat', DirectingModel)
    await data(client.post(STUDIO + '/projects', json={
        'id': project_id, 'name': '新库验收', 'style': '真人都市', 'default_video_ratio': '9:16',
    }), 201)
    assert (await data(client.get(f'{STUDIO}/projects/{project_id}')))['default_video_ratio'] == '9:16'
    await data(client.post(STUDIO + '/chapters', json={
        'id': chapter_id, 'project_id': project_id, 'index': 1, 'title': '第一章', 'raw_text': STORY,
    }), 201)
    directing = f'{STUDIO}/projects/{project_id}/directing'
    chapter = f'{directing}/chapters/{chapter_id}'
    sequence_id = await restore_division(client, chapter)
    canvas = await data(client.post(f'{chapter}/sequences/{sequence_id}/canvases', json={'name': '单卡摄影参考'}))
    canvas_path = f"{STUDIO}/generation-canvases/{canvas['id']}"
    scope = {'project_id': project_id}
    document = canvas['document']
    document['cards'].append({'id': 'photo', 'type': 'model.image', 'model_id': image_id,
                         'config': {'count': 1, 'target_ratio': '1:1', 'resolution_profile': 'standard'},
                         'prompt': {'segments': [{'id': 'text', 'kind': 'text', 'text': '桌旁的弟弟'}]}})
    save = {'request_id': 'save-photo', 'expected_revision': canvas['revision'], 'document': document}
    stored = await data(client.put(canvas_path, params=scope, json=save))
    assert await data(client.put(canvas_path, params=scope, json=save)) == stored
    assert (await client.put(canvas_path, params=scope, json={**save, 'request_id': 'stale'})).status_code == 409
    reopened = await data(client.get(canvas_path, params=scope))
    assert reopened['revision'] == stored['revision']
    assert reopened['document']['cards'][-1]['prompt']['segments'] == document['cards'][-1]['prompt']['segments']
    preview = await data(client.post(canvas_path + '/precheck', params=scope, json={'card_id': 'photo'}))
    assert preview['can_run'], preview
    run_request = {'request_id': 'run-photo', 'preview_token': preview['preview_token']}
    submission = await data(client.post(canvas_path + '/runs', params=scope, json=run_request))
    assert await data(client.post(canvas_path + '/runs', params=scope, json=run_request)) == submission
    conflict = await client.post(canvas_path + '/runs', params=scope, json={**run_request, 'preview_token': 'changed'})
    assert conflict.status_code == 409, conflict.text

    async with httpx.AsyncClient(transport=httpx.MockTransport(provider_response)) as external:
        worker = TaskWorker(sessions, client=external)
        try:
            result = await finish_task(client, worker, submission['task_ids'][0])
            file_id = result['outputs'][0]['file_id']
            runtime = await data(client.get(canvas_path + '/runtime', params=scope))
            assert runtime['current_outputs']['photo'][0]['file_id'] == file_id
            file_path = f'{STUDIO}/files/{file_id}'
            assert (await client.get(file_path + '/download')).content == IMAGE
            assert (await client.delete(file_path)).status_code == 409
            reference = await publish_actor(client, project_id, suffix, file_id)
            assert (await client.get(f'{STUDIO}/files/{reference}/download')).content == IMAGE
            monkeypatch.setattr('app.services.directing.media.probe_duration', lambda _: 5000)
            await check_production(client, sessions, worker, project_id, sequence_id, text_id, video_id, reference)
        finally:
            worker.text_pool.shutdown(wait=True)


@pytest.mark.asyncio
async def test_saved_asset_reference_delete_race(baseline_client, image_storage):
    client, sessions = baseline_client
    project = uuid4().hex
    await data(client.post(STUDIO + '/projects', json={'id': project, 'name': '参考保护', 'style': '真人都市'}), 201)
    for order in ('save', 'delete', 'race'):
        owner = uuid4().hex
        path = STUDIO + '/entities/scene/' + owner
        await data(client.post(STUDIO + '/entities/scene', json={'id': owner, 'name': owner, 'project_id': project}), 201)
        image = await data(client.post(STUDIO + '/files/upload', files={'file': ('ref.png', b'image', 'image/png')},
            data={'project_id': project, 'usage_kind': 'generation_upload'}), 201)
        mysql = sessions.kw['bind'].dialect.name == 'mysql'
        file_id = image['id']
        url = STUDIO + '/files/' + file_id
        release = url + '/upload-retention'
        async def save():
            return await client.patch(path, json={'references': [{'role': 'design', 'file_id': file_id.upper() if mysql else file_id}]})
        if order == 'save':
            assert (await save()).status_code == 200
            # MySQL 引用可匹配大小写变体，文件回执与删除仍要求上传返回的原编号。
            if mysql and file_id.upper() != file_id:
                alias = STUDIO + '/files/' + file_id.upper()
                refused = await client.delete(alias + '/upload-retention', params={'project_id': project})
                assert refused.status_code == 404
                assert (await client.delete(alias)).status_code == 409
            denial = await client.delete(release, params={'project_id': project})
            assert denial.status_code == 409 and owner in denial.json()['message'] and '参考保护' in denial.json()['message']
            assert (await client.delete(url)).status_code == 409
            assert (await client.patch(path, json={'references': []})).status_code == 200
        await data(client.delete(release, params={'project_id': project}))
        if order == 'race':
            if not mysql:
                continue
            put, remove = await asyncio.gather(save(), client.delete(url))
            assert (put.status_code, remove.status_code) in {(200, 409), (410, 200)}
        else:
            await data(client.delete(url))
            assert (await save()).status_code == 410


@pytest.mark.asyncio
async def test_saved_asset_reference_scope_and_atomic_replace(baseline_client, image_storage):
    client, _ = baseline_client
    async def upload(name):
        row = await data(client.post(STUDIO + '/files/upload', files={'file': (name, IMAGE, 'image/png')}), 201)
        return row['id']
    first, second = await upload('old.png'), await upload('new.png')
    url = STUDIO + '/files/'
    refs = [{'role': role, 'file_id': first} for role in ('design', 'style')]
    paths = []
    projects = []
    for kind in ('scene', 'scene', 'actor', 'prop', 'costume', 'character'):
        project, identity = uuid4().hex, uuid4().hex
        projects.append(project)
        await data(client.post(STUDIO + '/projects', json={'id': project, 'name': '同名项目', 'style': '真人都市'}), 201)
        prefix = STUDIO + '/entities/' + kind
        await data(client.post(prefix, json={'id': identity, 'name': '同名对象', 'project_id': project, 'references': refs}), 201)
        paths.append(prefix + '/' + identity)
    denied = await client.delete(url + first)
    assert denied.status_code == 409
    message = denied.json()['message']
    assert '6 个对象' in message and all(p in message for p in projects[:2])
    assert (await client.get(url + first + '/download')).content == IMAGE
    new_refs = [{'role': 'design', 'file_id': second}]
    failed = await client.patch(paths[0], json={'references': [*new_refs, {'role': 'design', 'file_id': 'missing'}]})
    assert failed.status_code == 404
    saved = await data(client.get(paths[0]))
    assert [r['file_id'] for r in saved['references']] == [first, first]
    await data(client.patch(paths[0], json={'references': new_refs}))
    assert (await client.delete(url + second)).status_code == 409
    for path in paths[1:]:
        assert (await client.delete(url + first)).status_code == 409
        params = {}
        if path.split('/')[-2] in ('actor', 'character'):
            scope = await data(client.get(path + '/removal'))
            params = {'review': scope['review']}
        await data(client.delete(path, params=params))
    assert (await client.get(url + first + '/download')).content == IMAGE
    await data(client.delete(url + first))

@pytest.mark.asyncio
async def test_saved_asset_reference_member_survives_replacement_and_deletion_attempts(baseline_client, image_storage):
    client, _ = baseline_client
    source, owner = uuid4().hex, uuid4().hex
    base = "/api/v1/studio"
    files = []
    for name in ("first", "second"):
        response = await client.post(base + "/files/upload", files={"file": (name + ".png", b"img", "image/png")})
        files.append(response.json()["data"]["id"])
    path = base + "/entities/scene"
    assert (await client.post(path, json={"id": source, "name": source})).status_code == 201
    image = (await client.post(f"{path}/{source}/images", json={"file_id": files[0], "view_angle": "LEFT"})).json()["data"]
    member = f"{path}/{source}/images/" + str(image["id"])
    reference = {"file_id": files[0], "role": "design", "source_kind": "scene", "source_id": source, "source_image_id": image["id"]}
    assert (await client.post(path, json={"id": owner, "name": owner, "references": [reference]})).status_code == 201
    assert (await client.patch(member, json={"file_id": files[1]})).status_code == 409
    assert (await client.delete(member)).status_code == 409
    assert (await client.delete(f"{path}/{source}")).status_code == 409
    assert (await client.patch(member, json={"is_primary": True})).status_code == 200
    assert (await client.delete(f"{path}/{owner}")).status_code == 200
    assert (await client.patch(member, json={"file_id": files[1]})).status_code == 200
