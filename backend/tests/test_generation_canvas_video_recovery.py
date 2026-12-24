"""通过运行快照验证升级前仅入历史的视频恢复。"""
import pytest
from alembic.config import Config
from alembic.migration import MigrationContext
from alembic.operations import Operations
from alembic.script import ScriptDirectory

from app.models.generation_canvas import CanvasCurrentOutput, CanvasResultSet, CanvasRun, CanvasRunNode
from app.models.studio import FileItem
from tests.test_generation_canvas_runs import runtime  # noqa: F401


@pytest.mark.asyncio
async def test_restore_only_latest_available_video_on_existing_empty_cards(runtime):
    doc = runtime.document
    doc['cards'] = [{'id': key, 'type': 'model.video'} for key in ('missing', 'existing')]
    saved = await runtime.client.put(runtime.url, json={'document': doc, 'expected_revision': 1, 'request_id': 'setup'})
    assert saved.status_code == 200, saved.text
    async with runtime.sessions.begin() as db:
        db.add(FileItem(tenant_id="default", id='clip', name='clip', type='video', storage_key='clip'))
        for index, (card, file) in enumerate([('missing', 'clip'), ('missing', 'clip'), ('missing', 'withdrawn'),
                                                ('existing', 'clip'), ('existing', 'clip'), ('removed', 'clip')]):
            run = CanvasRun(id=f'run{index}', canvas_id=runtime.canvas_id, revision=1, lifecycle='finished')
            db.add(run)
            await db.flush()
            output = {'source': {'canvas_id': runtime.canvas_id, 'card_id': card, 'port_id': 'video', 'position': 0},
                      'modality': 'video', 'file_id': file, 'result_set_id': f'result{index}'}
            node = CanvasRunNode(id=f'node{index}', run_id=run.id, canvas_id=runtime.canvas_id, card_id=card,
                execution_snapshot={'admitted_cursor': index + 1}, status='succeeded', stage='finished', basis={}, basis_hash='old', outputs=[output], result_set_id=f'result{index}')
            db.add(node)
            await db.flush()
            db.add(CanvasResultSet(id=node.result_set_id, canvas_id=runtime.canvas_id, node_id=node.id,
                card_id=card, basis={}, basis_hash='old', outputs=[output]))
        await db.flush()
        db.add(CanvasCurrentOutput(canvas_id=runtime.canvas_id, card_id='existing', result_set_id='result3'))
    def upgrade(connection):
        revision = ScriptDirectory.from_config(Config('alembic.ini')).get_revision('54af873a1f02')
        with Operations.context(MigrationContext.configure(connection)):
            # The runtime fixture starts at the final schema. Exercise both
            # directions around the data fixture to run the full upgrade.
            revision.module.downgrade()
            revision.module.upgrade()

    for _ in range(2):
        async with runtime.sessions.kw['bind'].begin() as connection:
            await connection.run_sync(upgrade)
        state = (await runtime.client.get(runtime.url + '/runtime')).json()['data']
        recovered = next(run['nodes'][0] for run in state['runs'] if run['id'] == 'run1')
        assert not recovered['current_output_updated']
        outputs = state['current_outputs']
        assert {key: values[0]['result_set_id'] for key, values in outputs.items()} == {
            'missing': 'result1', 'existing': 'result3'}
