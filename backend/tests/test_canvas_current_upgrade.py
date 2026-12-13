"""隔离库升级后，检查配置只退役明确时长比对。"""
from pathlib import Path
import runpy

from alembic.migration import MigrationContext
from alembic.operations import Operations
import pytest

from app.models.generation_canvas import GenerationCanvas
from app.models.task import Task
from tests.test_generation_canvas_runs import runtime  # noqa: F401


async def upgrade(runtime):
    def run(db):
        with Operations.context(MigrationContext.configure(db.connection())):
            runpy.run_path(str(Path(__file__).parents[1] / 'alembic/versions/102f9e98e9cf_current_acceptance.py'))['upgrade']()
    async with runtime.sessions.begin() as db:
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
        db.add(Task(id='accepted', kind='canvas_check', status='running', input_snapshot={'canvas_id': runtime.canvas_id}))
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
