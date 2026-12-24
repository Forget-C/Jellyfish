"""在隔离库重开旧分镜，区分自动外壳、人工组织和制作归属。"""
from copy import deepcopy
from datetime import datetime
from pathlib import Path
import runpy

from alembic.migration import MigrationContext
from alembic.operations import Operations
import pytest

from app.models.generation_canvas import CanvasCheckReport, GenerationCanvas
from app.models.task import Task
from tests.test_canvas_design_retirement import execute_text
from tests.test_generation_canvas_images import image_storage  # noqa: F401
from tests.test_generation_canvas_runs import accept, runtime  # noqa: F401


async def upgrade(sessions):
    def run(db):
        with Operations.context(MigrationContext.configure(db)):
            script = Path(__file__).parents[1] / 'alembic/versions/b8609b703fee_release_storyboard_singletons.py'
            runpy.run_path(str(script))['upgrade']()
    async with sessions.kw["bind"].begin() as db:
        await db.run_sync(run)


@pytest.mark.asyncio
@pytest.mark.parametrize('state', ['missing', 'cleared', 'transferred'])
async def test_preserve_productions_and_release_only_known_singletons(runtime, monkeypatch, state):
    await accept(runtime, 'historical')
    assert await execute_text(runtime.sessions, monkeypatch) == ['Frozen prompt']
    history = (await runtime.client.get(runtime.url + '/runtime')).json()['data']['runs']
    doc = runtime.document
    production = [{'model_card_id': 'm', 'role': 'text'}]
    old = {'id': 'old', 'type': 'direction.shot'}
    new = {'id': 'new', 'type': 'direction.shot'}
    if state != 'missing':
        old['productions'] = []
    if state == 'transferred':
        new['productions'] = production
    doc['cards'].extend([old, new, *({'id': key, 'type': 'content.text', 'text': key}
                                     for key in ('a', 'b', 'c', 'd'))])
    doc['storyboard'] = {'task_id': None, 'mode': 'faithful', 'source_version': 'v', 'origins': {}, 'objects': [],
                         'shots': [{'shot_id': 'one', 'card_id': 'old', 'group_id': 'auto', 'object_ids': [],
                                    'model_card_ids': ['m']},
                                   {'shot_id': 'two', 'card_id': 'new', 'group_id': 'multiple', 'object_ids': [],
                                    'model_card_ids': []}]}
    doc['groups'] = [
        {'id': 'auto', 'name': '自动分组', 'card_ids': ['m']},
        {'id': 'storyboard-stack-one-deadbeef', 'kind': 'stack', 'name': '设计', 'card_ids': ['old']},
        {'id': 'manual', 'name': '手工组', 'card_ids': ['a']},
        {'id': 'manual-stack', 'kind': 'stack', 'name': '手工堆叠', 'card_ids': ['b']},
        {'id': 'storyboard-stack-unknown', 'kind': 'stack', 'name': '来源不明', 'card_ids': ['c']},
        {'id': 'multiple', 'name': '多卡', 'card_ids': ['new', 'd']},
    ]
    async with runtime.sessions.begin() as db:
        row = await db.get(GenerationCanvas, doc['id'])
        row.document = deepcopy(doc)
        row.card_types = {card['id']: card['type'] for card in doc['cards']}
        db.add(CanvasCheckReport(id='report', canvas_id=doc['id'], check_card_id='review',
                                 created_at=datetime.now(), report={'conclusion': '历史'}))
        db.add(Task(initiator_user_id="admin", tenant_id="default", id='busy', kind='canvas_check', status='queued', input_snapshot={'canvas_id': doc['id']}))
    with pytest.raises(RuntimeError, match='busy'):
        await upgrade(runtime.sessions)
    async with runtime.sessions.begin() as db:
        (await db.get(Task, 'busy')).status = 'succeeded'
    await upgrade(runtime.sessions)
    await upgrade(runtime.sessions)
    async with runtime.sessions() as db:
        assert (await db.get(CanvasCheckReport, 'report')).report == {'conclusion': '历史'}
        row = await db.get(GenerationCanvas, doc['id'])
        assert row.revision == 2
        assert row.document == {**doc, 'groups': doc['groups'][2:]}
    assert (await runtime.client.get(runtime.url + '/runtime')).json()['data']['runs'] == history
    stale = await runtime.client.put(runtime.url, json={'request_id': 'stale', 'expected_revision': 1, 'document': doc})
    assert stale.status_code == 409
    opened = (await runtime.client.get(runtime.url)).raise_for_status().json()['data']['document']
    assert not opened['cards'][1].get('productions')
    assert opened['cards'][2].get('productions', []) == (production if state == 'transferred' else [])
    opened['cards'][2]['productions'] = production
    opened['groups'] += doc['groups'][:2]
    (await runtime.client.put(runtime.url, json={'request_id': 'associate', 'expected_revision': 2,
                                               'document': opened})).raise_for_status()
    saved = (await runtime.client.get(runtime.url)).raise_for_status().json()['data']['document']
    assert [group['id'] for group in saved['groups']] == [group['id'] for group in doc['groups'][2:]]
    assert saved['cards'][2]['productions'] == production
    await accept(runtime)
    assert await execute_text(runtime.sessions, monkeypatch) == ['Frozen prompt']


@pytest.mark.asyncio
async def test_shared_design_release_keeps_video_references(runtime, image_storage):
    from tests.test_generation_canvas_video import save_video_inputs

    await save_video_inputs(runtime)
    originals = dict(image_storage)
    before = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'v'})).json()['data']
    async with runtime.sessions.begin() as db:
        row = await db.get(GenerationCanvas, runtime.canvas_id)
        doc = deepcopy(row.document)
        doc['cards'].append({'id': 'design', 'type': 'review.check', 'name': '验收'})
        doc['storyboard'] = {'task_id': None, 'mode': 'faithful', 'source_version': 'v', 'objects': [], 'shots': [],
                             'origins': {'design': {'semantic_key': 'scene:design:shared'}}}
        doc['groups'] = [{'id': 'storyboard-stack-shared', 'name': '共享设计', 'kind': 'stack', 'card_ids': ['design']}]
        row.document = doc
    await upgrade(runtime.sessions)
    reopened = (await runtime.client.get(runtime.url)).raise_for_status().json()['data']['document']
    assert not reopened['groups']
    after = (await runtime.client.post(runtime.url + '/precheck', json={'card_id': 'v'})).json()['data']
    assert after['can_run'] and after['input']['video_media'] == before['input']['video_media']
    assert len(after['input']['media']) == 2
    assert image_storage == originals
