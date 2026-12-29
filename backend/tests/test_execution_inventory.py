"""Exercise the maintenance command against a dedicated migrated synthetic database."""
from datetime import datetime
import json
import os
import subprocess
import sys

import pytest
from sqlalchemy import false, null, select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.models import Chapter, FileItem, FileUsage, Project, Task, TaskInput, TaskOutput
from app.models.approval import ApprovalDecision, ApprovalSubject, ApprovalRequest
from app.models.canvas_assistant import CanvasAssistantQueuedMessage, CanvasAssistantSession
from app.models.experiment_sessions import ExperimentSession
from app.models.canvas_generation_approval import CanvasGenerationApproval
from app.models.directing import DivisionVersion, StoryboardDraft
from app.models.generation_canvas import GenerationCanvas
from app.models.task import TaskEvent
from app.models.llm import Provider
from tests.test_task_worker_access import loopback  # noqa: F401
from app.scripts.storyboard_retirement import copy_url


def inspect_inventory(url):
    return subprocess.run([sys.executable, '-m', 'app.scripts.execution_inventory'],
                          env={**os.environ, 'JELLYFISH_STORYBOARD_COPY_URL': url},
                          capture_output=True, text=True, timeout=30, check=False)


def test_refuses_non_rehearsal_database():
    result = inspect_inventory('mysql+aiomysql://127.0.0.1/not_a_rehearsal')
    assert result.returncode != 0 and '禁止连接' in result.stderr


async def populate(db, endpoint):
    db.add_all([Project(tenant_id='one', id='p', name='一', style='other'),
                Project(tenant_id='two', id='q', name='二', style='other'),
                Provider(id='local', tenant_id='one', name='合成', provider_key='openai', base_url=endpoint),
                FileItem(tenant_id='one', id='file', name='照片', type='image', storage_key='photo'),
                ApprovalSubject(id='subject', tenant_id='one', scope_key='p', scope_kind='project',
                                scope_id='p', object_type='card', object_id='card', active_request_id='approval')])
    await db.flush()
    db.add(Chapter(id='chapter', project_id='p', index=1, title='合成'))
    db.add(GenerationCanvas(id='canvas', tenant_id='one', project_id='p', document={}))
    db.add(ApprovalRequest(id='approval', subject_id='subject', version='1', submission_key='key',
                           submission_hash='hash', applicant_id='user', snapshot_ref='snap',
                           group_ids=['group'], group_states={'group': 'approved'}))
    for key, status, extra in [
        ('root', 'running', dict(input_snapshot={'chapter_batch': {'id': 'batch'}})),
        ('child', 'queued', dict(input_snapshot={'chapter_batch': {'id': 'batch', 'root_id': 'root'}})),
        ('unknown', 'failed', dict(error_code='chapter_request_unknown')),
        ('done', 'succeeded', dict(result={'text': '保留'}, storyboard_interaction={
            'budget_usage': {'output': 20}, 'resume': {'step': 1}, 'choice': '人工选择'})),
        ('remote', 'running', dict(kind='image_generation', provider_task_id='original')),
        ('media', 'succeeded', dict(kind='image_generation')),
        ('mixed', 'cancelled', dict(execution_progress={'format_version': 1}, storyboard_interaction={'resume': {}})),
        ('undated', 'queued', dict(storyboard_interaction=None)),
        ('foreign', 'failed', dict(tenant_id='two', project_id='q', provider_id=None)),
        ('scratch', 'failed', {}),
    ]:
        attrs = dict(kind='chapter_analysis', tenant_id='one', project_id='p', provider_id='local',
                     initiator_user_id='user', storyboard_interaction={'resume': {'step': 1}})
        if extra.get('kind') == 'image_generation':
            attrs['storyboard_interaction'] = None
        db.add(Task(id=key, status=status, **(attrs | extra)))
    await db.flush()
    db.add(CanvasAssistantSession(canvas_id='canvas'))
    await db.flush()
    db.add_all([
        ExperimentSession(id='lab', tenant_id='two', lab_type='text', active_turn='turn'),
        CanvasAssistantQueuedMessage(canvas_id='canvas', request_id='message', state='queued',
                                     position=1, request_digest='digest', command={}),
        ApprovalDecision(id='decision', request_id='approval', actor_id='user', action='approve',
                         source='manual', intent_hash='hash', group_ids=['group'], decided_at=datetime(2024, 1, 1)),
        TaskInput(task_id='remote', ordinal=0, role_path='reference', file_id='file'),
        DivisionVersion(id='version', chapter_id='chapter', number=1, origin='ai', source_version='1',
                        sequence_count=0, source_task_id='done', snapshot={}, mapping={}),
        StoryboardDraft(id='draft', chapter_id='chapter', revision=1, name='手改', stage='configure',
                        raw_text='正文', scenes=[], task_ids={'scene': 'done', 'other': 'foreign'},
                        waiting_authorizations=['waiting']),
        CanvasGenerationApproval(request_id='approval', canvas_id='canvas', project_id='p',
                                 card_id='card', group_id='group', basis_hash='hash', preview={}),
        TaskOutput(task_id='media', ordinal=0, file_id='file'),
        FileUsage(file_id='file', project_id='p', usage_kind='asset_image', source_ref='asset'),
        TaskEvent(task_id='done', cursor=1, type='completed', payload={'text': '保留'}),
    ])


async def snapshot(sessions, *, before_role_casting=False):
    # c08023000001 尚无项目选角、删除失败和对象长度列。旧快照补迁移默认值，升级后仍核对真实列值。
    def columns(model):
        for column in model.__table__.columns:
            if before_role_casting and model is Project and column.name == "role_casting":
                yield null().label(column.name)
            elif before_role_casting and model is FileItem and column.name == "deletion_sizes":
                yield null().label(column.name)
            elif before_role_casting and model is FileItem and column.name == "delete_storage_failed":
                yield false().label(column.name)
            else:
                yield column

    async with sessions() as db:
        return {model.__tablename__: (await db.execute(select(*columns(model)))).all()
                for model in (Task, StoryboardDraft, ApprovalRequest, CanvasGenerationApproval, TaskEvent,
                              ApprovalDecision, CanvasAssistantSession, CanvasAssistantQueuedMessage,
                              ExperimentSession, TaskInput, FileItem, FileUsage, TaskOutput, DivisionVersion, Chapter, Project, GenerationCanvas)}


@pytest.mark.integration
@pytest.mark.asyncio
async def test_inventory_preserves_queue_files_and_receipts(tmp_path, request):
    if not os.environ.get('JELLYFISH_STORYBOARD_COPY_URL'):
        pytest.skip('Requires a fresh local synthetic retirement database')
    url = copy_url()
    if not url.database.startswith('jellyfish_check_retirement_s02e7_'):
        pytest.skip('Use a dedicated S02e.7 rehearsal database')
    loopback = request.getfixturevalue("loopback")
    engine = create_async_engine(url)
    sessions = async_sessionmaker(engine)
    photo = tmp_path / 'photo'
    photo.write_bytes(b'synthetic')
    try:
        async with sessions.begin() as db:
            assert not await db.scalar(select(Task.id))
            await populate(db, loopback[0])
        before = await snapshot(sessions)
        result = inspect_inventory(os.environ['JELLYFISH_STORYBOARD_COPY_URL'])
        assert result.returncode == 0, result.stderr
        assert result.stdout == inspect_inventory(os.environ['JELLYFISH_STORYBOARD_COPY_URL']).stdout
        assert before == await snapshot(sessions)
        assert photo.read_bytes() == b'synthetic' and not loopback[1]
        report = json.loads(result.stdout)
        assert '人工选择' not in result.stdout and '正文' not in result.stdout
        tasks = report['tasks']
        assert tasks['child']['root'] == 'root' and tasks['root']['children'] == ['child']
        assert tasks['root']['release'] == ['running'] and tasks['child']['release'] == ['queued']
        assert tasks['unknown']['block'] == ['request_unknown']
        assert tasks['done']['keep'] == ['budget_usage', 'draft:draft:scene', 'event:1', 'result', 'version:version']
        assert tasks['done']['block'] == ['mixed_checkpoint']
        assert tasks['media']['keep'] == ['independent_media', 'task_outputs:file']
        assert tasks['remote']['keep'] == ['independent_media', 'remote_receipt', 'task_inputs:file']
        assert report['canvases']['canvas']['block'] == ['verify_queue:message']
        assert report['labs']['lab']['block'] == ['verify_turn']
        assert report['approvals']['approval']['decisions'] == ['decision']
        assert report['counts'] == dict(tasks=10, drafts=1, approvals=1, canvases=1, labs=1, files=1)
        assert report['files']['file']['uses'] == ['p:asset_image:asset']
        assert report['drafts']['draft']['release'] == ['waiting']
        assert report['approvals']['approval']['release'] == ['approved_unexecuted']
        assert report['drafts']['draft']['block'] == ['cross_scope:foreign']
        assert tasks['foreign']['block'] == ['cross_scope:draft']
        assert tasks['foreign']['tenant'] == 'two' and tasks['foreign']['project'] == 'q'
        assert tasks['undated']['block'] == tasks['mixed']['block'] == ['generation_unknown']
        assert [key for key, item in tasks.items() if item['remove']] == ['scratch']
        assert tasks['scratch']['remove'] == ['storyboard_interaction.resume.step']
        assert report['blocked'] is True
    finally:
        await engine.dispose()


@pytest.mark.asyncio
@pytest.mark.skipif(os.getenv('RUN_U04') != '1', reason='requires disposable Docker MySQL')
async def test_usage_scope():
    from tests.test_execution_preflight import rehearsal, inventory
    with rehearsal() as (_, _, url):
        subprocess.run([sys.executable, '-m', 'app.scripts.migrate_database'],
                       env=dict(os.environ, DATABASE_URL=url), check=True)
        engine = create_async_engine(url)
        sessions = async_sessionmaker(engine)
        try:
            async with sessions.begin() as db:
                db.add_all([Project(tenant_id='one', id='p', name='一', style='other'),
                            Project(tenant_id='two', id='q', name='二', style='other'),
                            FileItem(tenant_id='one', id='file', name='图', type='image', storage_key='photo')])
                await db.flush()
                for project in ('p', None):
                    db.add(FileUsage(file_id='file', project_id=project, usage_kind='canvas_image', source_ref='card'))
            assert not inventory(url)['blocked']
            async with sessions.begin() as db:
                db.add(FileUsage(file_id='file', project_id='q', usage_kind='asset_image', source_ref='asset'))
            report = inventory(url)
            assert report['blocked'] and report['files']['file']['block'] == ['cross_scope:q']
        finally:
            await engine.dispose()
