"""只在一次性、显式指定的章节分镜 MySQL 副本运行维护入口。"""
import json
import os
import subprocess
import sys
from uuid import uuid4

import pytest
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.models import Chapter, FileItem, FileUsage, Project, Prop, Task
from app.models.generation_canvas import GenerationCanvas
from app.models.directing import StoryboardDraft
from tests.services.test_task_mysql import isolated_database_url
from tests.test_generation_canvas_runs import runtime  # noqa: F401


def inspect_copy(url, *options):
    result = subprocess.run([sys.executable, '-m', 'app.scripts.storyboard_retirement', *options],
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
            db.add(Project(tenant_id="default", id=project, name='合成副本', style='other'))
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
            db.add(Project(tenant_id="default", id=project, name='合成副本', style='other'))
            await db.flush()
            db.add(Chapter(id=chapter, project_id=project, index=1, title='测试'))
            await db.flush()
            db.add(StoryboardDraft(id=waiting, chapter_id=chapter, revision=1, name='待核实', stage='verifying',
                                   raw_text='正文', scenes=[{}], waiting_authorizations=['a']))
            db.add(Task(initiator_user_id="admin", tenant_id="default", id=task, kind='directing_storyboard', target_type='storyboard_draft', target_id=waiting,
                        status='running', stage='awaiting_storyboard_answer', storyboard_interaction={'pending': {'id': 'q'}}))
            db.add(Task(initiator_user_id="admin", tenant_id="default", id=unknown, kind='directing_divide', target_type='storyboard_division', status='failed',
                        error_code='chapter_request_unknown'))
            db.add(Task(initiator_user_id="admin", tenant_id="default", id=other, kind='directing_divide', target_type='chapter', status='queued'))
            db.add(Task(initiator_user_id="admin", tenant_id="default", id=old, kind='directing_object_extract', target_type='storyboard_objects', status='failed'))
            db.add(StoryboardDraft(id=other, chapter_id=chapter, revision=2, name='旧任务仍被引用',
                                   raw_text='正文', stage='division', scenes=[], task_ids={'a': old}))
            db.add(Task(initiator_user_id="admin", tenant_id="default", id=live, kind='directing_divide', target_type='storyboard_division',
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
            db.add(Project(tenant_id="default", id=project, name='副本', style='other'))
            db.add(FileItem(tenant_id="default", id=file_id, name='封面', type='image', storage_key=file_id))
            await db.flush()
            db.add(Chapter(id=chapter, project_id=project, index=1, title='测试'))
            db.add(FileUsage(file_id=file_id, project_id=project, usage_kind='asset_image', source_ref='asset'))
            await db.flush()
            for key in (experiment, official, creating):
                doc = dict(id=key, project_id=project, name='画布', cover_file_id=file_id,
                           schema_version=1 if key == experiment else 2)
                db.add(GenerationCanvas(tenant_id="default", id=key, project_id=project, document=doc,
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
        assert experiment in inspect_copy(copy_url, '--remove-drafts', experiment)['blocked']
        assert experiment in inspect_copy(copy_url, '--remove-experiments', experiment)['blocked']
        # 正式画布文档损坏时也不能把解析失败当作实验归属证明。
        async with async_sessionmaker(engine).begin() as db:
            row = await db.get(GenerationCanvas, official)
            row.document = {**row.document, 'cards': 'invalid'}
        rejected = inspect_copy(copy_url, '--remove-drafts', official, '--remove-experiments', official)
        assert official in rejected['blocked']
        assert official in inspect_copy(copy_url)['canvases']
        options = ('--remove-drafts', experiment, '--remove-experiments', experiment)
        async with async_sessionmaker(engine).begin() as db:
            db.add(Task(initiator_user_id="admin", tenant_id="default", id=uuid4().hex, kind='other', status='succeeded', input_snapshot={'canvas_id': experiment}))
        assert experiment in inspect_copy(copy_url, *options)['blocked']
        assert experiment in inspect_copy(copy_url)['experimental_canvases']
    finally:
        await engine.dispose()


@pytest.mark.integration
@pytest.mark.asyncio
async def test_retired_tasks_cannot_restart_replay_or_publish(copy_url):
    from fastapi import HTTPException
    from app.services.task_service import TaskService

    engine = create_async_engine(copy_url)
    sessions = async_sessionmaker(engine)
    old, queued, active, unknown, current, other, sent = (uuid4().hex for _ in range(7))
    try:
        async with sessions.begin() as db:
            project, chapter, owner = (uuid4().hex for _ in range(3))
            db.add(Project(tenant_id="default", id=project, name='合成副本', style='other'))
            await db.flush()
            db.add(Chapter(id=chapter, project_id=project, index=1, title='测试'))
            await db.flush()
            db.add(StoryboardDraft(id=owner, chapter_id=chapter, revision=1, name='旧任务', stage='division',
                                   raw_text='正文', scenes=[]))
            db.add(Task(initiator_user_id="admin", tenant_id="default", id=old, kind='directing_storyboard', target_type='storyboard_draft', status='running',
                        target_id=owner, project_id=project,
                        worker_instance_id='old', stage='awaiting_storyboard_answer',
                        storyboard_interaction={'pending': {'id': 'question'}, 'resume': {'step': 1}}))
            db.add(Task(initiator_user_id="admin", tenant_id="default", id=queued, kind='directing_storyboard', target_type='storyboard_draft',
                        target_id=owner, project_id=project))
            db.add(Task(initiator_user_id="admin", tenant_id="default", id=active, kind='directing_chapter_clues', target_type='storyboard_clues', status='running'))
            db.add(Task(initiator_user_id="admin", tenant_id="default", id=unknown, kind='directing_note_extract', target_type='storyboard_note_extraction',
                        status='failed', storyboard_interaction={'request_state': 'pending'}))
            db.add(Task(initiator_user_id="admin", tenant_id="default", id=sent, kind='directing_object_organize', target_type='storyboard_organization',
                        status='failed', stage='submission_unknown'))
            db.add(Task(initiator_user_id="admin", tenant_id="default", id=current, kind='directing_divide', target_type='storyboard_division',
                        input_snapshot={'model_execution_basis': dict(model_id='m', model_name='m', provider_key='p',
                                                                      provider_id='p', base_url=None, model_params={})}))
            db.add(Task(initiator_user_id="admin", tenant_id="default", id=other, kind='directing_divide', target_type='chapter', status='failed'))
        blocked = inspect_copy(copy_url, '--retire-tasks', old, queued, active, unknown, current, other, sent)
        assert set(blocked['blocked']) == {active, unknown, current, other, sent}
        assert {old, queued} <= inspect_copy(copy_url)['tasks'].keys()
        result = inspect_copy(copy_url, '--retire-tasks', old, queued)
        assert set(result['retired']) == {old, queued}
        from tests.support.tenant import business_sessions
        async with (await business_sessions(engine)).begin() as db:
            service = TaskService(db)
            assert not await service.claim(queued, worker_id='new')
            assert not await service.requeue_storyboard(old, worker_id='old')
            assert await service.finish(old, result={'late': True}) is None
            with pytest.raises(HTTPException) as failure:
                await service.retry(old, request_id='again', reject_active=False)
            assert failure.value.status_code == 404
            assert await service.claim(current, worker_id='new')
        assert not {old, queued} & inspect_copy(copy_url)['tasks'].keys()
    finally:
        await engine.dispose()


@pytest.mark.integration
@pytest.mark.asyncio
async def test_retire_only_legacy_waits_and_scene_task_links(copy_url):
    engine = create_async_engine(copy_url)
    project, chapter, draft, task, live = (uuid4().hex for _ in range(5))
    basis = dict(model_id='m', model_name='m', provider_key='p', provider_id='p', base_url=None, model_params={})
    current = dict(basis='a' * 64, shooting_notes=[], source_explanations=[], model_execution_basis=basis,
                   planning=dict(unrevealed_names={}, related_scenes=[], chapter_clues=[]))
    try:
        async with async_sessionmaker(engine).begin() as db:
            db.add(Project(tenant_id="default", id=project, name='合成副本', style='other'))
            await db.flush()
            db.add(Chapter(id=chapter, project_id=project, index=1, title='测试'))
            await db.flush()
            db.add(StoryboardDraft(id=draft, chapter_id=chapter, name='旧等待', revision=1, raw_text='正文',
                                   stage='configure', scenes=[], task_ids={'a': task, 'b': live},
                                   waiting_authorizations={'c': {**current, 'planning': {}}, 'd': current}))
            db.add(Task(initiator_user_id="admin", tenant_id="default", id=task, kind='directing_storyboard', target_type='storyboard_draft', target_id=draft,
                        status='failed', project_id=project, storyboard_interaction={'repair': {'scope': 'a'}}))
            db.add(Task(initiator_user_id="admin", tenant_id="default", id=live, kind='directing_storyboard', target_type='storyboard_draft', target_id=draft,
                        status='succeeded', project_id=project, input_snapshot={
                            'model_execution_basis': basis, 'scene_id': 'b', 'run_args': {
                                'script_text': '正文', 'source_version': 'a' * 64, 'source_start': 0,
                                'source_explanations': [], 'shooting_notes': [], **current['planning']}}))
        assert task in inspect_copy(copy_url, '--retire-tasks', task)['blocked']
        rejected = inspect_copy(copy_url, '--retire-tasks', task, live, '--retire-waiting', draft)
        assert live in rejected['blocked']
        assert inspect_copy(copy_url)['drafts'][draft]['legacy_waits'] == ['c']
        result = inspect_copy(copy_url, '--retire-tasks', task, '--retire-waiting', draft)
        assert result['retired'] == [task]
        assert result['revoked'] == {draft: ['c']}
        report = inspect_copy(copy_url)
        assert report['drafts'][draft]['blockers'] == ['waiting_authorization']
        assert report['drafts'][draft]['legacy_waits'] == []
        assert report['tasks'][live]['draft_references'] == [draft]
        assert task not in report['tasks']
        assert inspect_copy(copy_url, '--retire-waiting', draft)['revoked'] == {}
    finally:
        await engine.dispose()


@pytest.mark.integration
@pytest.mark.asyncio
async def test_remove_only_confirmed_incompatible_drafts(copy_url):
    from httpx import ASGITransport, AsyncClient
    from app.dependencies import get_db
    from app.main import app

    engine = create_async_engine(copy_url)
    sessions = async_sessionmaker(engine, expire_on_commit=False)

    async def database():
        async with sessions.begin() as db:
            yield db

    project, chapter, old, keep, unknown, creating, file_id = (uuid4().hex for _ in range(7))
    try:
        async with async_sessionmaker(engine).begin() as db:
            prop = uuid4().hex
            db.add(Prop(tenant_id="default", id=prop, name=prop))
            db.add(Project(tenant_id="default", id=project, name='清理演练', style='真人都市'))
            db.add(FileItem(tenant_id="default", id=file_id, name='照片', type='image', storage_key=file_id))
            await db.flush()
            db.add(Chapter(id=chapter, project_id=project, index=1, title='手表', raw_text='手表'))
            db.add(FileUsage(file_id=file_id, project_id=project, usage_kind='asset_image', source_ref='asset'))
            await db.flush()
            db.add(GenerationCanvas(tenant_id="default", id=creating, project_id=project, kind='creating',
                                    document=dict(id=creating, project_id=project, name='未完成', cover_file_id=file_id)))
            db.add(StoryboardDraft(id=old, chapter_id=chapter, name='不兼容', revision=1, raw_text='手表',
                                   stage='configure', scenes=[{}], canvas_id=creating,
                                   contexts={'a': {'objects': [{'story_id': 'watch'}]}},
                                   appearances={'watch': {'gold': {}}}, candidate_edits={'a': {'items': {'watch': {}}}}))
            db.add(StoryboardDraft(id=keep, chapter_id=chapter, name='保留', revision=1, raw_text='手表',
                                   stage='division', scenes=[]))
            db.add(StoryboardDraft(id=unknown, chapter_id=chapter, name='未决', revision=1, raw_text='手表',
                                   stage='verifying', scenes=[{}]))
        before = inspect_copy(copy_url)
        assert [before['drafts'][old][field] for field in ('members', 'groups', 'appearances', 'candidate_edits')] == [1, 1, 1, 1]
        blocked = inspect_copy(copy_url, '--remove-drafts', old, keep, unknown)
        assert set(blocked['blocked']) == {keep, unknown}
        assert inspect_copy(copy_url) == before
        result = inspect_copy(copy_url, '--remove-drafts', old)
        assert result == {'blocked': {}, 'removed_drafts': [old], 'removed_canvases': [creating]}
        after = inspect_copy(copy_url)
        assert old not in after['drafts'] and creating not in after['canvases']
        assert after['protected_files'][file_id] == dict(usages=['asset_image'], drafts=[], tasks=[], canvases=[])
        assert prop in after['protected']['props']
        assert after['protected'] == before['protected']
        assert after['drafts'][keep] == before['drafts'][keep]
        assert not inspect_copy(copy_url, '--remove-drafts', old)['removed_drafts']
        assert inspect_copy(copy_url) == after
        previous = dict(app.dependency_overrides)
        app.dependency_overrides[get_db] = database
        try:
            async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test/api/v1/studio/') as client:
                opened = (await client.get(f'projects/{project}')).raise_for_status().json()['data']
                assert opened['name'] == '清理演练'
                source = (await client.get(f'chapters/{chapter}')).raise_for_status().json()['data']
                assert source['title'] == source['raw_text'] == '手表'
                asset = (await client.get(f'entities/prop/{prop}')).raise_for_status().json()['data']
                assert asset['name'] == prop
                media = (await client.get(f'files/{file_id}')).raise_for_status().json()['data']
                assert media['name'] == '照片' and not media['deleted']
                assert [(u['project_id'], u['usage_kind']) for u in media['usages']] == [(project, 'asset_image')]
                path = f'chapters/{chapter}/storyboard-drafts/{keep}'
                params = {'project_id': project}
                saved = (await client.get(path, params=params)).raise_for_status().json()['data']
                assert saved['raw_text'] == '手表'
                edit = {'revision': saved['revision'], 'source_version': saved['source_version'], 'stage': 'configure',
                        'scenes': [{'id': 'watch', 'title': '表盘', 'span': {'start': 0, 'end': 2}}]}
                (await client.put(path, params=params, json=edit)).raise_for_status()
                assert (await client.get(path, params=params)).json()['data']['scenes'][0]['title'] == '表盘'
        finally:
            app.dependency_overrides.clear()
            app.dependency_overrides.update(previous)
        assert unknown in inspect_copy(copy_url)['drafts']
    finally:
        await engine.dispose()


@pytest.mark.integration
@pytest.mark.asyncio
@pytest.mark.parametrize('runtime', ['mysql'], indirect=True)
async def test_review_experiment_separately_and_reopen_official_canvas(copy_url, runtime):
    project, official = runtime.project_id, runtime.canvas_id
    chapter, owner, receipt, experiment = (uuid4().hex for _ in range(4))
    async with runtime.sessions.begin() as db:
        db.add(Chapter(id=chapter, project_id=project, index=1, title='测试', raw_text='正文'))
        await db.flush()
        db.add(GenerationCanvas(tenant_id="default", id=experiment, project_id=project, kind='scene',
                                document=dict(id=experiment, project_id=project, name='实验', schema_version=1)))
        for key, canvas_id in ((owner, experiment), (receipt, official)):
            db.add(StoryboardDraft(id=key, chapter_id=chapter, revision=1, name='回执', stage='delivered',
                                   raw_text='正文', scenes=[], canvas_id=canvas_id))
    options = ('--remove-drafts', owner, '--remove-experiments', experiment)
    assert official in inspect_copy(copy_url, *options, official)['blocked']
    assert inspect_copy(copy_url, *options) == {'blocked': {}, 'removed_canvases': [experiment], 'removed_drafts': [owner]}
    after = inspect_copy(copy_url)
    assert owner not in after['drafts'] and experiment not in after['canvases']
    assert after['drafts'][receipt]['canvas_id'] == official
    client, url = runtime.client, runtime.url
    opened = (await client.get(url)).raise_for_status().json()['data']
    doc = opened['document']
    doc['cards'][0]['prompt']['segments'][0]['text'] = '编辑后'
    (await client.put(url, json={'request_id': 'edit', 'expected_revision': opened['revision'],
                                'document': doc})).raise_for_status()
    assert (await client.get(url)).raise_for_status().json()['data']['document'] == doc
    assert (await client.post(url + '/precheck', json={'card_id': 'm'})).raise_for_status().json()['data']['can_run']
    assert not inspect_copy(copy_url, *options)['removed_canvases']


@pytest.mark.integration
@pytest.mark.asyncio
async def test_preflight_checks_saved_scene_meaning_before_listing_candidates(copy_url):
    engine = create_async_engine(copy_url)
    project, chapter, invalid, uncertain, delivery = (uuid4().hex for _ in range(5))
    try:
        async with async_sessionmaker(engine).begin() as db:
            db.add(Project(tenant_id="default", id=project, name='合成副本', style='other'))
            await db.flush()
            db.add(Chapter(id=chapter, project_id=project, index=1, title='改稿', raw_text='更长的新正文'))
            await db.flush()
            for key in (invalid, uncertain, delivery):
                scene = dict(id='a', title='场次', span=dict(start=0, end=3 if key == invalid else 2))
                db.add(StoryboardDraft(id=key, chapter_id=chapter, name='方案', revision=1,
                                       raw_text='正文', stage='configure', scenes=[scene],
                                       contexts={'a': {'unknown_field': 1}} if key == uncertain else None,
                                       delivery_request={'request_id': 'pending'} if key == delivery else None))
        report = inspect_copy(copy_url)
        assert invalid in report['candidates']['drafts']
        assert 'unclassified' in report['drafts'][uncertain]['blockers']
        assert uncertain not in report['candidates']['drafts']
        assert 'delivery_unknown' in report['drafts'][delivery]['blockers']
        assert report == inspect_copy(copy_url)
    finally:
        await engine.dispose()


@pytest.mark.integration
@pytest.mark.asyncio
async def test_preflight_distinguishes_missing_authority_unknown_owner_and_shared_recovery(copy_url):
    engine = create_async_engine(copy_url)
    project, chapter, draft, legacy, orphan, shared = (uuid4().hex for _ in range(6))
    model = dict(model_id='m', model_name='m', provider_key='p', provider_id='p', base_url=None, model_params={})
    try:
        async with async_sessionmaker(engine).begin() as db:
            db.add(Project(tenant_id="default", id=project, name='合成副本', style='other'))
            await db.flush()
            db.add(Chapter(id=chapter, project_id=project, index=1, title='正文'))
            await db.flush()
            db.add(StoryboardDraft(id=draft, chapter_id=chapter, revision=1, name='方案', stage='configure',
                                   raw_text='正文', scenes=[dict(id='a', title='门', span=dict(start=0, end=2))]))
            for key in (legacy, orphan, shared):
                db.add(Task(initiator_user_id="admin", tenant_id="default", id=key, kind='directing_storyboard', target_type='storyboard_draft',
                            target_id=draft if key != orphan else None, status='failed', project_id=project,
                            input_snapshot={'model_execution_basis': model, 'scene_id': 'a',
                                            'run_args': {'script_text': '正文'}}))
            await db.flush()
            db.add(Task(initiator_user_id="admin", tenant_id="default", id=uuid4().hex, kind='other', status='failed', retry_of_task_id=shared))
        report = inspect_copy(copy_url)
        assert legacy in report['candidates']['tasks']
        assert 'ownership_unknown' in report['tasks'][orphan]['blockers']
        assert 'shared_reference' in report['tasks'][shared]['blockers']
        assert not {shared, orphan} & set(report['candidates']['tasks'])
        assert chapter in report['protected']['chapters']
        assert project in report['protected']['projects']
        result = inspect_copy(copy_url, '--retire-tasks', legacy, orphan)
        assert result['blocked'] == {orphan: 'ownership_unknown'}
        assert inspect_copy(copy_url) == report
    finally:
        await engine.dispose()
