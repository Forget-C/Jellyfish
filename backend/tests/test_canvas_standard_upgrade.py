"""通过隔离升级、重开和真实任务执行器验证整卡文字标准的原位转换。"""
from copy import deepcopy
from pathlib import Path
import runpy

from alembic.migration import MigrationContext
from alembic.operations import Operations
import pytest

from app.models.generation_canvas import GenerationCanvas
from app.models.task import Task
from app.services.generation_canvas.retirement_upgrade import upgrade_manual_acceptance
from tests.test_canvas_design_retirement import execute_text
from tests.test_generation_canvas_images import image_storage  # noqa: F401
from tests.test_generation_canvas_runs import accept, runtime  # noqa: F401


async def upgrade(sessions):
    def run(db):
        with Operations.context(MigrationContext.configure(db)):
            runpy.run_path(str(Path(__file__).parents[1] / 'alembic/versions/49b802df36ac_convert_canvas_standards.py'))['upgrade']()
        upgrade_manual_acceptance(db)
    async with sessions.kw["bind"].begin() as db:
        await db.run_sync(run)


@pytest.mark.asyncio
async def test_convert_standard_once_at_each_prompt_position(runtime, monkeypatch):
    doc = runtime.document
    model = doc['cards'][0]
    doc['cards'].extend([
        {'id': 'new', 'type': 'direction.criterion', 'name': '新标准', 'criterion_id': 'new',
         'standard': {'state': 'fact', 'text': '右手握伞'}},
        {'id': 'old', 'type': 'direction.criterion', 'name': '旧标准', 'criterion_id': 'old',
         'standard': {'state': 'fact', 'document': {'segments': [{'kind': 'text', 'id': 't', 'text': '灰衣'}]}},
         'acceptance_requirements': [{'id': 'shirt', 'content': '灰衣', 'enabled': True, 'stage': 'post'}]},
        {'id': 'shot', 'type': 'direction.shot', 'input_bindings': [{'id': 'implicit', 'input_port': 'acceptance_basis',
          'source': {'canvas_id': doc['id'], 'card_id': 'new', 'port_id': 'criterion', 'position': 0}}]},
    ])
    model['input_bindings'] = [{'id': key, 'input_port': 'text',
        'source': {'canvas_id': doc['id'], 'card_id': key, 'port_id': 'text', 'position': 0}} for key in ('old', 'new', 'missing')]
    model['prompt']['segments'] = [
        {'kind': 'reference', 'id': 'missing-ref', 'binding_id': 'missing'},
        {'kind': 'reference', 'id': 'a', 'binding_id': 'new'}, {'kind': 'text', 'id': 'b', 'text': '，'},
        {'kind': 'reference', 'id': 'c', 'binding_id': 'old'}, {'kind': 'reference', 'id': 'd', 'binding_id': 'new'}]
    doc['edges'] = [{'id': 'implicit', 'source_card': 'new', 'source_port': 'criterion',
                     'target_card': 'shot', 'target_port': 'acceptance_basis'},
                    {'id': 'keep', 'source_card': 'old', 'source_port': 'criterion',
                     'target_card': 'm', 'target_port': 'acceptance_basis'}]
    doc['input_order'] = {'shot': {'acceptance_basis': ['implicit']}, 'm': {'acceptance_basis': ['keep']}}
    async with runtime.sessions.begin() as db:
        row = await db.get(GenerationCanvas, doc['id'])
        row.document = doc
        row.card_types = {card['id']: card['type'] for card in doc['cards']}
        row.card_types['missing'] = 'direction.criterion'
        db.add(Task(initiator_user_id="admin", tenant_id="default", id='busy', kind='canvas_check', status='queued', input_snapshot={'canvas_id': runtime.canvas_id}))
    with pytest.raises(RuntimeError, match='busy'):
        await upgrade(runtime.sessions)
    async with runtime.sessions.begin() as db:
        (await db.get(Task, 'busy')).status = 'succeeded'
    await upgrade(runtime.sessions)
    await upgrade(runtime.sessions)
    saved = (await runtime.client.get(runtime.url)).raise_for_status().json()['data']
    assert saved['revision'] == 3
    document = saved['document']
    model, new, old, shot = document['cards']
    [item] = new['acceptance_requirements']
    assert not item['enabled'] and item['stage'] == 'both'
    [existing] = old['acceptance_requirements']
    assert existing['id'] == 'shirt' and existing['enabled'] and existing['stage'] == 'post'
    assert not model['input_bindings'] and not shot['input_bindings']
    assert [edge['id'] for edge in document['edges']] == ['keep']
    assert [part['text'] for part in model['prompt']['segments']] == ['右手握伞', '，', '灰衣', '右手握伞']
    (await runtime.client.put(runtime.url, json={'request_id': 'saved', 'expected_revision': 3, 'document': document})).raise_for_status()
    _, preview = await accept(runtime)
    assert preview['input']['text'] == '右手握伞，灰衣右手握伞'
    assert await execute_text(runtime.sessions, monkeypatch) == ['右手握伞，灰衣右手握伞']


@pytest.mark.asyncio
async def test_complex_standard_drops_only_its_media(runtime, image_storage):
    from tests.test_generation_canvas_video import instruction, ref, save_video_inputs

    await save_video_inputs(runtime, 'vidu', [
        {'kind': 'text', 'id': 'before', 'text': '让 '}, ref('a', 'body'),
        {'kind': 'text', 'id': 'after', 'text': ' 转身。'},
        instruction('主体参考', ['a'], '张三'), instruction('主体参考', ['b'], '张三', 'same')])
    async with runtime.sessions.begin() as db:
        row = await db.get(GenerationCanvas, runtime.canvas_id)
        doc = deepcopy(row.document)
        video = doc['cards'][-1]
        source = {'canvas_id': runtime.canvas_id, 'card_id': 'a', 'port_id': 'image', 'position': 0}
        doc['cards'].append({'id': 'old', 'type': 'direction.criterion', 'name': '携带媒体',
            'standard': {'document': {'segments': [{'id': 'photo', 'kind': 'reference', 'source': source}]}}})
        video['input_bindings'].append({'id': 'old-binding', 'input_port': 'text',
                                        'source': {**source, 'card_id': 'old', 'port_id': 'text'}})
        video['prompt']['segments'].append({'kind': 'reference', 'id': 'last', 'binding_id': 'old-binding'})
        video['design_media_uses'] = [{'id': 'extra', 'input_port': 'first_frame', 'source': source}]
        row.document = doc
    await upgrade(runtime.sessions)
    opened = (await runtime.client.get(runtime.url)).raise_for_status().json()['data']
    video = opened['document']['cards'][-2]
    assert not video.get('design_media_uses')
    assert not opened['document']['cards'][-1].get('acceptance_requirements')
    preview = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'v'})).json()['data']
    assert preview['can_run'] and len(preview['input']['media']) == 2
