"""隔离库升级后，检查配置只退役明确时长比对。"""
from pathlib import Path
import runpy
from datetime import UTC, datetime

from alembic.migration import MigrationContext
from alembic.operations import Operations
import pytest

from app.models.generation_canvas import CanvasCheckReport, GenerationCanvas
from app.models.task import Task
from tests.test_generation_canvas_runs import runtime  # noqa: F401


async def upgrade(runtime):
    def run(db):
        with Operations.context(MigrationContext.configure(db)):
            runpy.run_path(str(Path(__file__).parents[1] / 'alembic/versions/102f9e98e9cf_current_acceptance.py'))['upgrade']()
    async with runtime.sessions.kw["bind"].begin() as db:
        await db.run_sync(run)
    return (await runtime.client.get(runtime.url)).raise_for_status().json()['data']


@pytest.mark.asyncio
async def test_remove_only_duration_check_settings(runtime):
    async with runtime.sessions.begin() as db:
        row = await db.get(GenerationCanvas, runtime.canvas_id)
        row.document = {**row.document, 'cards': [
            {'id': 'only', 'type': 'review.check', 'enabled_categories': ['P06']},
            {'id': 'mix', 'type': 'review.check', 'enabled_categories': ['P01', 'P06'],
             'check_model_id': runtime.model_id, 'disabled_items': ['P06:a:b', 'P01:a:b'],
             'scope_notes': {'P06:a:b': '时长', 'P01:a:b': '保留'}}]}
        db.add(Task(initiator_user_id="admin", tenant_id="default", id='accepted', kind='canvas_check', status='running', input_snapshot={'canvas_id': runtime.canvas_id}))
    with pytest.raises(RuntimeError, match='accepted'):
        await upgrade(runtime)
    async with runtime.sessions.begin() as db:
        task = await db.get(Task, 'accepted')
        assert task.status == 'running'
        task.status = 'succeeded'
    current = await upgrade(runtime)
    only, mix = current['document']['cards']
    assert only['enabled_categories'] == [] and not only.get('check_model_id')
    assert mix['enabled_categories'] == ['P01'] and mix['check_model_id'] == runtime.model_id
    assert mix['disabled_items'] == ['P01:a:b'] and mix['scope_notes'] == {'P01:a:b': '保留'}
    again = await upgrade(runtime)
    assert again['document'] == current['document'] and again['revision'] == current['revision']


@pytest.mark.asyncio
async def test_upgrade_preserves_original_duration_evidence_and_recheck_note(runtime):
    now = datetime.now(UTC)
    result = {'item_id': 'P06:shot:duration', 'outcome': 'risk', 'message': '预计十秒', 'boundary': '原镜头'}
    report = {'id': 'duration-history', 'check_card_id': 'archive', 'created_at': now.isoformat(), 'scope': 'item',
              'basis': {'target_card_id': 'm', 'revision': 1, 'basis_hash': 'original', 'model_id': None,
                        'parameters': {}, 'input': {'card_id': 'm', 'text': '第一段'}},
              'items': [{'id': result['item_id'], 'category': 'P06', 'label': '时长', 'field_id': 'estimated_duration',
                         'source': {'canvas_id': runtime.canvas_id, 'card_id': 'shot', 'port_id': 'text', 'position': 0},
                         'requirement': '预计十秒', 'enabled': True}], 'results': [result],
              'recheck_item_ids': [result['item_id']],
              'recheck': {'report_id': 'original', 'clarification': '仅看第一段', 'original_result': result}}
    async with runtime.sessions.begin() as db:
        db.add(CanvasCheckReport(id=report['id'], canvas_id=runtime.canvas_id, check_card_id='archive',
                                 created_at=now.replace(tzinfo=None), report=report))
    for _ in range(2):
        await upgrade(runtime)
        saved, = (await runtime.client.get(runtime.url + '/check-reports/archived')).raise_for_status().json()['data']
        assert saved['items'][0]['category'] == 'P06'
        assert saved['results'][0]['message'] == '预计十秒'
        assert saved['recheck']['clarification'] == '仅看第一段'
        assert 'recheck_item_ids' not in saved


@pytest.mark.asyncio
async def test_scope_becomes_literal_text_once_without_replacing_source(runtime):
    ref = {'id': 'ref', 'kind': 'reference', 'source': {'canvas_id': runtime.canvas_id,
           'card_id': 'text', 'port_id': 'text', 'position': 0}}
    async with runtime.sessions.begin() as db:
        row = await db.get(GenerationCanvas, runtime.canvas_id)
        row.document = {**row.document, 'cards': [
            {'id': 'text', 'type': 'content.text', 'text': '灯光'},
            {'id': 'empty', 'type': 'direction.shot', 'scope': {'condition': '  '}},
            {'id': 'single', 'type': 'direction.shot', 'scope': {'phase': '调色完成后'}},
            {'id': 'shot', 'type': 'direction.shot', 'source_locator': '第 5 段',
             'visible_result': {'text': '清晰', 'state': 'fact',
                                'document': {'segments': [ref, {'id': 'body', 'kind': 'text', 'text': '清晰'}]}},
             'scope': {'description': '手部', 'phase': '声音', 'condition': '举手时'}}],
             'edges': [{'id': 'edge', 'source_card': 'text', 'source_port': 'text',
                        'target_card': 'shot', 'target_port': 'text'}], 'input_order': {'shot': {'text': ['edge']}}}
    current = await upgrade(runtime)
    _, empty, single, shot = current['document']['cards']
    assert empty['visible_result']['text'] == ''
    assert single['visible_result']['text'] == '制作阶段：调色完成后'
    assert shot['source_locator'] == '第 5 段'
    segments = shot['visible_result']['document']['segments']
    assert segments[0]['source']['card_id'] == 'text' and segments[1]['id'] == 'body'
    assert segments[-1]['text'] == '\n适用范围：手部\n制作阶段：声音\n适用条件：举手时'
    assert segments[-1]['literal']
    again = await upgrade(runtime)
    assert again['document'] == current['document'] and again['revision'] == current['revision']
