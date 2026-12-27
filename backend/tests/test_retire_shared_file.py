"""H-06 旧助手解除附件时，项目原件、保存位置、报告和独立受理均可查回。"""
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
import os
import subprocess
import sys

import httpx
import pytest
from sqlalchemy import insert, select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.api.identity import current_principal
from app.api.permissions import get_permission_policy
from app.bootstrap import bootstrap_all_registries
from app.core.contracts.file_service import FileConflict, FileUpload
from app.core.tenant_access import TenantAccess
from app.dependencies import get_db
from app.main import app
from app.models.canvas_assistant import CanvasAssistantSession, CanvasAssistantTurn
from app.models.studio import FileItem, Project
from app.schemas.canvas_checks import CanvasCheckReportRead
from app.schemas.generation_canvas import CanvasCreate, CanvasSave
from app.services.generation_canvas.approved_generation import CanvasGenerationApprovals
from app.services.generation_canvas.assistant import CanvasAssistant
from app.services.generation_canvas.assistant_media import resolve_assistant_media, retain_assistant_media
from app.services.generation_canvas.checks import CanvasChecks, persist_check_report
from app.services.generation_canvas.edits import canvas_edits
from app.services.generation_canvas.lifecycle import free_canvas_lifecycle
from app.services.studio.file_locations import request_file_deletion
from app.services.studio.files import build_file_service
from app.services.task_service import utcnow
from app.task_worker import TaskWorker, WorkerLimits
from tests.agent_validation.lab_chain import delayed_archive
from tests.support.tenant import business_sessions
from tests.test_execution_preflight import inventory, rehearsal
from tests.test_file_access_api import Members, portrait_bytes
from tests.test_remote_media_task_events import tick
from tests.test_retire_media import delegate, videos  # noqa: F401


async def prepare(sessions, raw, data):
    async with sessions.begin() as db:
        db.add(Project(id='p', name='合成项目', style='other'))
        await db.flush()
        photo = await build_file_service(db).upload_file(FileUpload(
            'original.png', BytesIO(data), 'image/png', len(data), project_id='p', usage_kind='upload'))
        canvas = await free_canvas_lifecycle(db).create_free(CanvasCreate(name='素材'))
        document = canvas.document.model_dump(mode='json')
        document['cards'] = [dict(id='still', type='content.image', file_id=photo.id),
                             dict(id='review', type='review.check')]
        command = CanvasSave(request_id='save', expected_revision=canvas.revision, document=document)
        saved = await canvas_edits(db, None).save(canvas.id, command)
        await retain_assistant_media(db, None, canvas.id, [photo.id])
        source = dict(canvas_id=canvas.id, card_id='still', port_id='image', position=0)
        report = CanvasCheckReportRead(
            id='independent', check_card_id='review', created_at=utcnow(), scope='all',
            basis=dict(target_card_id='still', revision=canvas.revision + 1, model_id=None,
                       basis_hash='fixed', parameters={}, input=dict(card_id='still')),
            items=[dict(id='color', category='visual', label='颜色', source=source, field_id='color',
                        requirement='橙色', enabled=True)],
            results=[dict(item_id='color', outcome='conforming', message='橙色', boundary='原图')],
            materials=[dict(token='A', source=source, modality='image', file_id=photo.id)])
        await persist_check_report(db, canvas.id, report, {})
    async with raw.begin() as db:
        db.add(CanvasAssistantSession(canvas_id=canvas.id, sequence=1))
        await db.flush()
        await db.execute(insert(CanvasAssistantTurn.__table__).values(
            canvas_id=canvas.id, request_id='old', model_id='old', sequence=1, text='核对色彩',
            stopped=True, reply='已停止', attachments=[dict(file_id=photo.id, name=photo.name,
                                                        file_type='image', observation='image')]))
    return photo, canvas.id, command, saved


async def verify(sessions, case, data, *, reset):
    photo, canvas, command, saved = case
    async with sessions.begin() as db:
        files = build_file_service(db)
        record, uses = await files.get_file(photo.id)
        assert record == photo and not record.deleted
        assert (await files.download_file(photo.id)).content == data
        expected = {('p', 'upload', ''), (None, 'canvas_content', canvas + ':still')}
        if not reset:
            expected.add((None, 'canvas_assistant_attachment', canvas + ':assistant'))
        assert {(u.project_id, u.usage_kind, u.source_ref) for u in uses} == expected
        assert photo.id in await resolve_assistant_media(db, 'p', [photo.id])
        current = await free_canvas_lifecycle(db).read(canvas)
        assert current.revision == command.expected_revision + 1
        assert current.document.cards[0].file_id == photo.id
        report, = await CanvasChecks(db, None).reports(canvas, 'review')
        assert report.id == 'independent' and report.basis.revision == current.revision
        material, = report.materials
        assert material.file_id == photo.id and material.source.card_id == 'still'
        assert report.results[0].message == '橙色'
        assert await canvas_edits(db, None).save(canvas, command) == saved
        turns = (await CanvasAssistant(db, None).history(canvas)).turns
        if reset:
            assert not turns
        else:
            turn, = turns
            assert turn.stopped and turn.attachments[0].file_id == photo.id
        return {u.id for u in uses if u.usage_kind != 'canvas_assistant_attachment'}


async def check_access(engine, monkeypatch, photo, canvas=None):
    members = Members()
    members.tenant = 'default'

    def access():
        return TenantAccess(members.current(), engine, policy=members, identity_provider=members)

    async def database():
        async with access().session() as db:
            yield db

    monkeypatch.setitem(app.dependency_overrides, get_db, database)
    monkeypatch.setitem(app.dependency_overrides, current_principal, members.current)
    monkeypatch.setitem(app.dependency_overrides, get_permission_policy, lambda: members)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='http://test') as client:
        assert (await client.get(photo.thumbnail)).content == portrait_bytes()
        if canvas:
            members.user = 'admin'  # 仍是画布作者，现无租户管理或项目读取权。
            async with access().session() as db:
                turn, = (await CanvasAssistant(db, None).history(canvas)).turns
                assert turn.reply == '已停止'
                old_id = turn.attachments[0].file_id
                assert old_id == photo.id
                assert not await resolve_assistant_media(db, None, [old_id])
            assert (await client.get(photo.thumbnail)).status_code == 404
        members.user = 'outsider'
        for members.tenant in ('default', 'other'):
            assert (await client.get(photo.thumbnail)).status_code == 404
            async with access().session() as db:
                assert not await resolve_assistant_media(db, None, [photo.id])


@pytest.mark.asyncio
@pytest.mark.skipif(os.getenv('RUN_H06') != '1', reason='requires disposable Docker MySQL')
async def test_shared_file_survives_reset(videos, monkeypatch):
    with TemporaryDirectory() as directory:
        await rehearse(videos, monkeypatch, Path(directory))


async def rehearse(videos, monkeypatch, tmp_path):
    bootstrap_all_registries()
    endpoint, calls, ready = videos
    _, release = delayed_archive(monkeypatch, tmp_path)
    release.set()
    data = portrait_bytes()
    with rehearsal() as (_, _, url):
        env = dict(PATH=os.environ['PATH'], DATABASE_URL=url)
        subprocess.run([sys.executable, '-m', 'alembic', 'upgrade', 'c08023000001'], env=env, check=True)
        engine = create_async_engine(url)
        try:
            sessions = await business_sessions(engine)
            raw = async_sessionmaker(engine, expire_on_commit=False)
            case = await prepare(sessions, raw, data)
            photo, canvas, *_ = case
            async with sessions() as db:
                view, uses = await build_file_service(db).get_file(photo.id)
                assert view == photo and len(uses) == 3
                assert (await build_file_service(db).download_file(photo.id)).content == data
            async with httpx.AsyncClient(trust_env=False) as client:
                _, access, decision, *_ = await delegate(sessions, endpoint)
                worker = TaskWorker(raw, client=client, limits=WorkerLimits(poll=0))
                try:
                    await tick(worker)
                finally:
                    worker.text_pool.shutdown()
                assert calls == [('POST', '/videos')]
                await engine.dispose()
                subprocess.run([sys.executable, '-m', 'app.scripts.migrate_database'], env=env, check=True)
                inventory(url)
                retained = await verify(sessions, case, data, reset=False)
                await check_access(engine, monkeypatch, photo, canvas)
                async with sessions.begin() as db:
                    before = await CanvasGenerationApprovals(db).read_receipt(access, decision)
                    assert before.state == 'admitted' and before.admission
                    await CanvasAssistant(db, None).reset(canvas, conversation_generation=0)
                with pytest.raises(FileConflict):
                    async with sessions.begin() as db:
                        await request_file_deletion(db, photo.id, None)
                assert await verify(sessions, case, data, reset=True) == retained
                await check_access(engine, monkeypatch, photo)
                async with raw() as db:
                    owner = (await db.execute(select(FileItem.tenant_id, FileItem.owner_user_id, FileItem.storage_key)
                                              .where(FileItem.id == photo.id))).one()
                    assert owner[:2] == ('default', None)
                    assert (tmp_path / owner.storage_key).read_bytes() == data
                assert calls == [('POST', '/videos')]
                ready['remote1'] = b'original-video'
                worker = TaskWorker(raw, client=client)
                try:
                    await tick(worker)
                    await tick(worker)
                finally:
                    worker.text_pool.shutdown()
                async with sessions() as db:
                    after = await CanvasGenerationApprovals(db).read_receipt(access, decision)
                    assert after.admission == before.admission and after.state == 'succeeded'
                    output, = after.run.nodes[0].outputs
                    assert (await build_file_service(db).download_file(output.file_id)).content == b'original-video'
                assert calls == [('POST', '/videos'), ('GET', '/videos/remote1'), ('GET', '/videos/remote1/content')]
        finally:
            await engine.dispose()
