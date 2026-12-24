"""离线升级、正式画布接口与受控供应商形成完整回归。"""
import asyncio
from copy import deepcopy
import json
from pathlib import Path
import runpy
from types import SimpleNamespace

from alembic.migration import MigrationContext
from alembic.operations import Operations
import pytest

from app.models.generation_canvas import GenerationCanvas
from app.models.task import Task
from app.services.generation_canvas.retirement_upgrade import RETIRED_TYPES
from app.task_worker import TaskWorker
from tests.canvas_urls import canvas_url, seed_scene_canvas
from tests.test_generation_canvas_api import canvas_client, canvas_file_store  # noqa: F401
from tests.test_generation_canvas_images import image_storage  # noqa: F401
from tests.test_generation_canvas_runs import accept, runtime  # noqa: F401


async def migrate(sessions):
    def run(connection):
        with Operations.context(MigrationContext.configure(connection)):
            for script in ['c8a7d2264f23_retire_designs.py', '11e1045dec38_manual_canvas_acceptance.py']:
                runpy.run_path(str(Path(__file__).parents[1] / 'alembic/versions' / script))['upgrade']()
    async with sessions.kw["bind"].begin() as db:
        await db.run_sync(run)


def legacy(document):
    doc = deepcopy(document)
    key = doc['id']
    cards = doc['cards']
    cards.extend([{'id': name, 'type': name} for name in sorted(RETIRED_TYPES)])
    removed = 'direction.movement'
    source = {'canvas_id': key, 'card_id': removed, 'port_id': 'text', 'position': 0}
    group = {'id': 'production', 'name': '制作组', 'card_ids': [removed, 'm', 'shot']}
    binding = {'id': 'old', 'input_port': 'text', 'source': source}
    cards.extend([
        {'id': 'shot', 'type': 'direction.shot', 'name': '雨夜', 'input_bindings': [binding]},
        {'id': 'criterion', 'type': 'direction.criterion', 'name': '要求'},
        {'id': 'check', 'type': 'review.check', 'auto_post_check': True},
        {'id': 'caption', 'type': 'content.text', 'text': '大雨。'},
        {'id': 'still', 'type': 'model.image', 'input_bindings': [binding],
         'frame_targets': [{'binding_id': 'old', 'state_id': 'start'}]},
        {'id': 'v', 'type': 'model.video', 'generated_prompt': {'designs': [{'card_id': removed, 'placement': 'before'}]},
         'input_bindings': [{'id': name, 'source': {**source, 'card_id': name, 'port_id': 'image'},
                             'input_port': 'subject_image', 'subject_name': '女主'} for name in ('first', 'second')]},
        *[{'id': name, 'type': 'content.image'} for name in ('first', 'second')],
    ])
    if not any(card['id'] == 'm' for card in cards):
        cards.append({'id': 'm', 'type': 'model.text', 'model_id': 'canvas-text'})
    model = next(card for card in cards if card['id'] == 'm')
    model.update(input_bindings=[binding, {'id': 'live', 'input_port': 'text', 'source': {**source, 'card_id': 'caption'}}],
                 prompt={'segments': [{'id': 'rendered', 'kind': 'text', 'text': '慢推。'},
                                      {'id': 'old-pos', 'kind': 'reference', 'binding_id': 'old'},
                                      {'id': 'live-pos', 'kind': 'reference', 'binding_id': 'live'}]})
    doc.update(groups=[group], edges=[{'id': eid, 'source_card': card_id, 'source_port': 'text', 'target_card': 'm',
                                      'target_port': 'text'} for eid, card_id in [('old', removed), ('live', 'caption')]],
               input_order={'m': {'text': ['old', 'live']}}, display_titles={**doc.get('display_titles', {}), 'card:' + removed: '退役'})
    for name in ('first', 'second'):
        doc['edges'].append({'id': name, 'source_card': name, 'source_port': 'image', 'target_card': 'v', 'target_port': 'subject_image'})
    doc['input_order']['v'] = {'subject_image': ['second', 'first']}
    return doc


async def inject(sessions, doc):
    async with sessions.begin() as db:
        row = await db.get(GenerationCanvas, doc['id'])
        row.document = legacy(doc)
        row.card_types = {card['id']: card['type'] for card in row.document['cards']}


@pytest.mark.asyncio
async def test_upgrade_preserves_real_request_and_rejects_reintroduction(runtime, monkeypatch):
    await inject(runtime.sessions, runtime.document)
    async with runtime.sessions.begin() as db:
        db.add(Task(initiator_user_id="admin", tenant_id="default", id='busy', kind='canvas_check', status='queued', input_snapshot={'canvas_id': runtime.canvas_id}))
    with pytest.raises(RuntimeError, match='busy'):
        await migrate(runtime.sessions)
    async with runtime.sessions.begin() as db:
        assert (await db.get(GenerationCanvas, runtime.canvas_id)).revision == 1
        (await db.get(Task, 'busy')).status = 'succeeded'
    await migrate(runtime.sessions)
    await migrate(runtime.sessions)
    client, url = runtime.client, runtime.url
    saved = (await client.get(url)).raise_for_status().json()['data']
    doc = saved['document']
    assert saved['revision'] == 3
    assert not any(name in json.dumps(doc) for name in RETIRED_TYPES)
    cards = {card['id']: card for card in doc['cards']}
    assert {'shot', 'criterion', 'check'} <= cards.keys()
    assert not cards['check'].get('auto_post_check') and not cards['m'].get('automatic_check')
    assert not cards['still'].get('frame_targets')
    assert doc['groups'][0]['card_ids'] == ['m', 'shot']
    assert [b['subject_name'] for b in cards['v']['input_bindings']] == ['女主', '女主']
    assert doc['input_order'] == {'m': {'text': ['live']}, 'v': {'subject_image': ['second', 'first']}}
    cards['caption']['text'] = '细雨。'
    response = await client.put(url, json={'request_id': 'after', 'expected_revision': 3, 'document': doc})
    assert response.is_success, response.text
    _, preview = await accept(runtime)
    assert preview['input']['text'] == '慢推。细雨。'
    assert await execute_text(runtime.sessions, monkeypatch) == ['慢推。细雨。']


async def execute_text(sessions, monkeypatch):
    sent = []

    class Provider:
        def __init__(self, **_kwargs):
            pass

        async def astream(self, messages):
            sent.append(messages[0].content)
            yield SimpleNamespace(content='已收到')

    monkeypatch.setattr('app.task_worker.build_langchain_chat', Provider)
    worker = TaskWorker(sessions)
    try:
        await worker.tick()
        await asyncio.gather(*worker.jobs.values())
        return sent
    finally:
        worker.text_pool.shutdown(wait=True)


@pytest.mark.asyncio
async def test_same_catalog_and_rejection_after_upgrade(canvas_client, monkeypatch):
    client = canvas_client
    from app.models.llm import Provider
    async with client.canvas_sessions.begin() as db:
        (await db.get(Provider, "canvas-provider")).api_key = "local-test-key"
    (await client.post('/chapters', json={'id': 'ch', 'project_id': 'p', 'title': '雨', 'index': 1, 'raw_text': '雨夜。'})).raise_for_status()
    controls = {}
    for index in range(2):
        chapter = (await client.post('/chapters/ch/canvases', params={
            'project_id': 'p', 'request_id': f'11111111-1111-4111-a111-11111111111{index}'})).raise_for_status().json()['data']
        scene = (await seed_scene_canvas(client, '/canvases/p', json={'name': '场次'})).raise_for_status().json()['data']
        if index:
            for item in [scene, chapter]:
                await inject(client.canvas_sessions, item['document'])
        else:
            controls.update({canvas_url('/canvases/p/' + item['id']): item for item in [scene, chapter]})
    free = (await client.post('/canvases', json={'name': '自由'})).raise_for_status().json()['data']
    controls['/canvases/' + free['id']] = free
    await migrate(client.canvas_sessions)
    await migrate(client.canvas_sessions)
    for item in (scene, chapter):
        url = canvas_url('/canvases/p/' + item['id'])
        current = (await client.get(url)).raise_for_status().json()['data']
        assert current['revision'] == 2
        assert (await client.get(url + '/cards/m/compile')).json()['data']['text'] == '慢推。大雨。'
        document = current['document']
        next(card for card in document['cards'] if card['id'] == 'caption')['text'] = '小雨。'
        (await client.put(url, json={'request_id': 'edit', 'expected_revision': 2, 'document': document})).raise_for_status()
        assert (await client.get(url)).raise_for_status().json()['data']['revision'] == 3
        preview = (await client.post(url + '/precheck', json={'card_id': 'm'})).raise_for_status().json()['data']
        assert preview['can_run'], preview
        (await client.post(url + '/runs', json={'request_id': 'submit', 'preview_token': preview['preview_token']})).raise_for_status()
        assert await execute_text(client.canvas_sessions, monkeypatch) == ['慢推。小雨。']
    for url, control in controls.items():
        opened = (await client.get(url)).raise_for_status().json()['data']
        assert opened['document'] == control['document'] and opened['revision'] == 0
        catalog = (await client.get(url + '/catalog')).raise_for_status().json()['data']
        assert {item['type'] for item in catalog['cards'] if item['type'].startswith('direction.')} == {'direction.shot'}
        opened['document']['cards'].append({'id': 'again', 'type': 'direction.movement'})
        denied = await client.put(url, json={'request_id': 'restore', 'expected_revision': 0, 'document': opened['document']})
        assert denied.status_code == 422, denied.text


@pytest.mark.asyncio
async def test_video_subject_preserves_real_media_when_design_use_expires(runtime, image_storage):
    import base64
    import httpx
    from sqlalchemy import select
    from app.models.studio_file_usages import FileUsage
    from tests.test_generation_canvas_video import instruction, ref, save_video_inputs

    await save_video_inputs(runtime, 'vidu', [
        {'kind': 'text', 'id': 'before', 'text': '让 '}, ref('a', 'body'),
        {'kind': 'text', 'id': 'after', 'text': ' 转身。'},
        instruction('主体参考', ['a'], '张三'), instruction('主体参考', ['b'], '张三', 'same')])
    old_ref = runtime.canvas_id + ':old:example'
    async with runtime.sessions.begin() as db:
        row = await db.get(GenerationCanvas, runtime.canvas_id)
        doc = deepcopy(row.document)
        video = doc['cards'][-1]
        source = {'canvas_id': runtime.canvas_id, 'card_id': 'a', 'port_id': 'image', 'position': 0}
        file_id = doc['cards'][0]['file_id']
        doc['cards'].append({'id': 'old', 'type': 'direction.performance',
                             'examples': [{'id': 'example', 'source': source, 'file_id': file_id}]})
        video['input_bindings'].append({'id': 'old-binding', 'input_port': 'text',
                                        'source': {**source, 'card_id': 'old', 'port_id': 'text'}})
        video['design_media_uses'] = [{'id': 'extra', 'input_port': 'first_frame', 'source': source}]
        row.document = doc
        db.add(FileUsage(file_id=file_id, project_id=runtime.project_id, usage_kind='canvas_content', source_ref=old_ref))
    await migrate(runtime.sessions)
    async with runtime.sessions() as db:
        refs = set(await db.scalars(select(FileUsage.source_ref).where(FileUsage.file_id == file_id)))
        assert old_ref not in refs and runtime.canvas_id + ':a' in refs
    opened = (await runtime.client.get(runtime.url)).raise_for_status().json()['data']
    assert not opened['document']['cards'][-1].get('design_media_uses')
    preview = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'v'})).json()['data']
    (await runtime.client.post(runtime.url + '/runs', json={
        'request_id': 'after-upgrade', 'preview_token': preview['preview_token']})).raise_for_status()
    calls = []

    def send(request):
        calls.append(json.loads(request.content))
        return httpx.Response(200, json={'task_id': 'mock'})

    async with httpx.AsyncClient(transport=httpx.MockTransport(send)) as client:
        worker = TaskWorker(runtime.sessions, client=client)
        try:
            await worker.tick()
            await asyncio.gather(*worker.jobs.values())
        finally:
            worker.text_pool.shutdown(wait=True)
    assert calls[0]['prompt'] == '让 @张三 转身。'
    assert [(subject['name'], [base64.b64decode(image.split(',')[1]) for image in subject['images']])
            for subject in calls[0]['subjects']] == [('张三', [b'first-image', b'last-image'])]


def test_current_openapi_excludes_retired_designs():
    from app.main import app

    schema = app.openapi()
    public = json.dumps(schema, ensure_ascii=False)
    assert not any(name in public for name in RETIRED_TYPES)
    assert 'add_movement_card' not in public
    assert 'movement_field' not in public
    assert 'frame_targets' not in public
    assert 'AcceptanceCriterionCard' not in schema['components']['schemas']
    assert {'ShotDesignCard', 'CheckCard'} <= schema['components']['schemas'].keys()


@pytest.mark.asyncio
async def test_upgrade_keeps_suspended_subject_order_without_removed_references(runtime):
    async with runtime.sessions.begin() as db:
        row = await db.get(GenerationCanvas, runtime.canvas_id)
        doc = legacy(runtime.document)
        video = next(card for card in doc['cards'] if card['id'] == 'v')
        video['model_id'] = 'video-provider'
        video['input_bindings'].append(next(card for card in doc['cards'] if card['id'] == 'm')['input_bindings'][0])
        video['prompt'] = {'segments': [{'id': 'r', 'kind': 'reference', 'binding_id': 'old'},
                                        {'id': 'body', 'kind': 'text', 'text': '回望'}]}
        doc['storyboard'] = {'visual_continuity': {'v': {'suspended': {
            'model_id': 'video-provider', 'prompt_order': ['r', 'subject', 'body'],
            'input_bindings': {'0': video['input_bindings'].pop(0)},
            'prompt_segments': {'1': {'id': 'subject', 'kind': 'reference', 'binding_id': 'first'}},
        }}}}
        row.document = doc
    await migrate(runtime.sessions)
    async with runtime.sessions() as db:
        doc = (await db.get(GenerationCanvas, runtime.canvas_id)).document
        saved = doc['storyboard']['visual_continuity']['v']['suspended']
        assert saved['prompt_order'] == ['subject', 'body']
        assert saved['prompt_segments']['1']['binding_id'] == 'first'
