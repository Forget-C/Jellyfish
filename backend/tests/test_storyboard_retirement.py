"""只在一次性、显式指定的章节分镜 MySQL 副本运行维护入口。"""
import json
import os
import subprocess
import sys
from uuid import uuid4

import pytest
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.models import Chapter, FileItem, FileUsage, Project, Task
from app.models.generation_canvas import GenerationCanvas
from app.models.directing import StoryboardDraft
from tests.services.test_task_mysql import isolated_database_url


def inspect_copy(url):
    result = subprocess.run([sys.executable, '-m', 'app.scripts.storyboard_retirement'],
                            env={**os.environ, 'JELLYFISH_STORYBOARD_COPY_URL': url},
                            capture_output=True, text=True, check=False)
    assert result.returncode == 0, result.stderr
    return json.loads(result.stdout)


@pytest.fixture
def copy_url():
    value = isolated_database_url()
    if not make_url(value).database.startswith('jellyfish_check_retirement_'):
        pytest.skip('Requires a dedicated retirement rehearsal database')
    return value


@pytest.mark.integration
@pytest.mark.asyncio
async def test_contract_not_age_or_origin_decides_compatibility(copy_url):
    engine = create_async_engine(copy_url)
    project, chapter, keep, old = (uuid4().hex for _ in range(4))
    span = {'start': 0, 'end': 2}
    member = dict(id='watch', kind='prop', name='手表', description='金色', excerpt='手表', span=span)
    try:
        async with async_sessionmaker(engine).begin() as db:
            db.add(Project(id=project, name='合成副本', style='other'))
            await db.flush()
            db.add(Chapter(id=chapter, project_id=project, index=1, title='测试', raw_text='手表'))
            await db.flush()
            for key, scenes in [(keep, [dict(id='a', title='手表', span=span)]), (old, [{'id': 'a'}])]:
                db.add(StoryboardDraft(id=key, chapter_id=chapter, revision=1, name='初稿', stage='configure',
                                       raw_text='手表', scenes=scenes, contexts={'a': {'objects': [member]}}))
        report = inspect_copy(copy_url)
        assert report == inspect_copy(copy_url)
        assert report['drafts'][keep]['compatible']
        assert not report['drafts'][old]['compatible']
        assert report['drafts'][old]['members'] == 1
        assert old in report['candidates']['drafts'] and keep not in report['candidates']['drafts']
    finally:
        await engine.dispose()


@pytest.mark.integration
@pytest.mark.asyncio
async def test_unresolved_execution_and_delivery_block_retirement(copy_url):
    engine = create_async_engine(copy_url)
    project, chapter, old, live, task, unknown, other, waiting = (uuid4().hex for _ in range(8))
    try:
        async with async_sessionmaker(engine).begin() as db:
            db.add(Project(id=project, name='合成副本', style='other'))
            await db.flush()
            db.add(Chapter(id=chapter, project_id=project, index=1, title='测试'))
            await db.flush()
            db.add(StoryboardDraft(id=waiting, chapter_id=chapter, revision=1, name='待核实', stage='verifying',
                                   raw_text='正文', scenes=[{}], waiting_authorizations=['a']))
            db.add(Task(id=task, kind='directing_storyboard', target_type='storyboard_draft', target_id=waiting,
                        status='running', stage='awaiting_storyboard_answer', storyboard_interaction={'pending': {'id': 'q'}}))
            db.add(Task(id=unknown, kind='directing_divide', target_type='storyboard_division', status='failed',
                        error_code='chapter_request_unknown'))
            db.add(Task(id=other, kind='directing_divide', target_type='chapter', status='queued'))
            db.add(Task(id=old, kind='directing_object_extract', target_type='storyboard_objects', status='failed'))
            db.add(StoryboardDraft(id=other, chapter_id=chapter, revision=2, name='旧任务仍被引用',
                                   raw_text='正文', stage='division', scenes=[], task_ids={'a': old}))
            db.add(Task(id=live, kind='directing_divide', target_type='storyboard_division',
                        input_snapshot={'model_execution_basis': dict(model_id='m', model_name='m', provider_key='p',
                                                                      provider_id='p', base_url=None, model_params={})}))
        report = inspect_copy(copy_url)
        assert report['drafts'][waiting]['blockers'] == ['delivery_unknown', 'waiting_authorization']
        assert waiting not in report['candidates']['drafts']
        assert report['tasks'][task]['blockers'] == ['active_write', 'question']
        assert report['tasks'][unknown]['blockers'] == ['request_unknown']
        assert other not in report['tasks']
        assert report['tasks'][live]['compatible']
        assert not report['tasks'][task]['compatible']
        assert set(report['candidates']['tasks']) & {old, live, task, unknown, other} == set()
        assert report['tasks'][old]['draft_references'] == [other]
    finally:
        await engine.dispose()


@pytest.mark.integration
@pytest.mark.asyncio
async def test_shared_files_and_delivery_receipts_are_protected(copy_url):
    engine = create_async_engine(copy_url)
    project, chapter, file_id, experiment, official, creating = (uuid4().hex for _ in range(6))
    try:
        async with async_sessionmaker(engine).begin() as db:
            db.add(Project(id=project, name='副本', style='other'))
            db.add(FileItem(id=file_id, name='封面', type='image', storage_key=file_id))
            await db.flush()
            db.add(Chapter(id=chapter, project_id=project, index=1, title='测试'))
            db.add(FileUsage(file_id=file_id, project_id=project, usage_kind='asset_image', source_ref='asset'))
            await db.flush()
            for key in (experiment, official, creating):
                doc = dict(id=key, project_id=project, name='画布', cover_file_id=file_id,
                           schema_version=1 if key == experiment else 2)
                db.add(GenerationCanvas(id=key, project_id=project, document=doc,
                                        kind='creating' if key == creating else 'scene'))
                db.add(StoryboardDraft(id=key, chapter_id=chapter, revision=1, name='草稿', canvas_id=key,
                                       raw_text='正文', stage='configure' if key == creating else 'delivered',
                                       scenes=[{}] if key == creating else []))
        report = inspect_copy(copy_url)
        assert experiment in report['experimental_canvases']
        assert report['canvases'][official]['compatible']
        assert report['canvases'][creating]['kind'] == 'creating'
        assert report['protected_files'][file_id]['usages'] == ['asset_image']
        assert set(report['protected_files'][file_id]['canvases']) == {experiment, official, creating}
        assert set(report['candidates']['creating_canvases']) & {experiment, official, creating} == {creating}
        assert not {experiment, official} & set(report['candidates']['drafts'])
    finally:
        await engine.dispose()
