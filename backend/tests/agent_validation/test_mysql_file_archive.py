"""M-08。视频归档挂起时，在项目读取许可和回环实收两端分别撤权。"""
import asyncio
import base64
from http.server import ThreadingHTTPServer
from io import BytesIO
import json
import os
from threading import Event, Thread

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.bootstrap import bootstrap_all_registries
from app.core.contracts.file_service import FileConflict, FileUpload
from app.models.llm import Provider, Model
from app.models.studio import FileItem
from app.schemas.canvas_checks import CanvasBatchRun
from app.schemas.generation_canvas import CanvasSave
from app.services.generation_canvas.approved_generation import CanvasGenerationApprovals
from app.services.generation_canvas.assistant import CanvasAssistant
from app.services.generation_canvas.edits import canvas_edits
from app.services.generation_canvas.lifecycle import free_canvas_lifecycle
from app.services.generation_canvas.runs import canvas_check_runs
from app.services.studio.file_locations import request_file_deletion
from app.services.studio.files import build_file_service
from app.services.task_service import TaskService
from app.task_worker import TaskWorker
from tests.agent_validation.controlled import provider
from tests.agent_validation.lab_chain import delayed_archive
from tests.isolated_mysql import TARGET_ENV, isolated_mysql_url, require_separate_mysql_database
from tests.support.tenant import business_sessions
from tests.test_canvas_material_checks import question
from tests.test_file_access_api import Members, portrait_bytes
from tests.test_generation_canvas_checks import connect_check
from tests.test_generation_canvas_check_reference_media import solid_png
from tests.test_remote_media_task_events import tick
from tests.test_retire_media import delegate, videos  # noqa: F401
from tests.test_retire_shared_file import prepare, check_access


class Reader(Members):
    def __init__(self):
        super().__init__()
        self.tenant, self.user = 'default', 'admin'
        self.read.add('p')
        self.checking = asyncio.Event()
        self.resume = asyncio.Event()

    async def access_for(self, principal, project_id):
        if project_id == 'p':
            self.checking.set()
            await self.resume.wait()
        return await super().access_for(principal, project_id)


async def submit(sessions, canvas, endpoint):
    async with sessions.begin() as db:
        db.add(Provider(id='vision', provider_key='aliyun_bailian', name='aliyun_bailian',
                        api_key='test', base_url=endpoint))
        await db.flush()
        db.add(Model(id='view', name='qwen3-vl-plus', provider_id='vision', category='text'))
        await db.flush()
        current = await free_canvas_lifecycle(db).read(canvas)
        doc = current.document.model_dump(mode='json')
        doc['cards'].extend([dict(type='content.text', id='text', text='橙色'),
                             dict(type='review.check', id='check', check_model_id='view',
                                  acceptance_requirements=[question(canvas, ['still', 'text'])])])
        for card in ('still', 'text'):
            connect_check(doc, card, edge_id=card)
        await canvas_edits(db, None).save(canvas, CanvasSave(
            request_id='connect', expected_revision=current.revision, document=doc))
    async with sessions.begin() as db:
        runs = canvas_check_runs(db, None)
        rows = await runs.preview_batch(canvas, 'check', 'post', None)
        row, = [r for r in rows if r.materials]
        assert row.estimated_calls == 1, row.reason
        report, = await runs.run_batch(canvas, 'check', CanvasBatchRun(
            request_id='compare', stage='post', keys=[row.key], expected_calls=1))
        return report.id


async def blue_photo(sessions):
    async with sessions.begin() as db:
        data = solid_png((0, 0, 255))
        photo = await build_file_service(db).upload_file(FileUpload(
            'next.png', BytesIO(data), 'image/png', len(data), project_id='p', usage_kind='upload'))
        return photo.id


async def replace(sessions, canvas, selected):
    async with sessions.begin() as db:
        current = await free_canvas_lifecycle(db).read(canvas)
        doc = current.document.model_dump(mode='json')
        doc['cards'][0]["file_id"] = selected
        await canvas_edits(db, None).save(canvas, CanvasSave(
            request_id='replace', expected_revision=current.revision, document=doc))


@pytest.mark.asyncio
@pytest.mark.skipif(not os.getenv(TARGET_ENV), reason='requires empty migrated isolated MySQL')
@pytest.mark.parametrize('received', [False, True])
async def test_archive(videos, monkeypatch, tmp_path, received):
    target = isolated_mysql_url(os.environ[TARGET_ENV])
    require_separate_mysql_database(target, allow_dispatched=True)
    bootstrap_all_registries()
    engine = create_async_engine(target)
    receipts, release = [], Event()

    def answer(request):
        assert release.wait(25)
        payload = json.loads(request['messages'][1]['content'][0]['text'])
        return json.dumps(dict(results=[dict(item_id=payload['requirements'][0]['item_id'],
            outcome='conforming', message='橙色', evidence=[
                dict(token=m['token'], description='橙色') for m in payload['materials']])]))

    with ThreadingHTTPServer(('127.0.0.1', 0), provider(receipts, iter([(answer, 'stop')]))) as server:
        thread = Thread(target=server.serve_forever)
        thread.start()
        try:
            async with httpx.AsyncClient(trust_env=False) as client, asyncio.timeout(40):
                await race(engine, client, videos, monkeypatch, tmp_path, received, receipts, release,
                           f'http://127.0.0.1:{server.server_port}/compatible-mode/v1')
        finally:
            release.set()
            server.shutdown()
            thread.join()
            await engine.dispose()


async def race(engine, client, videos, monkeypatch, root, received, receipts, release, endpoint):
    uploading, archive = delayed_archive(monkeypatch, root)
    archive.set()
    sessions = await business_sessions(engine)
    raw = async_sessionmaker(engine, expire_on_commit=False)
    data = portrait_bytes()
    photo, canvas, *_ = await prepare(sessions, raw, data)
    selected = await blue_photo(sessions)
    video_url, calls, ready = videos
    _, access, decision, *_ = await delegate(sessions, video_url)
    worker = TaskWorker(raw, client=client)
    reader = Reader()
    review = TaskWorker(raw, client=client, policy=reader, identity_provider=reader)
    jobs = []
    try:
        await tick(worker)
        ready['remote1'] = b'original-video'
        uploading.clear()
        archive.clear()

        async def poll():
            while not uploading.is_set():
                await tick(worker)
                await asyncio.sleep(.05)

        jobs.append(asyncio.create_task(poll()))
        await asyncio.wait_for(uploading.wait(), 10)
        report_id = await submit(sessions, canvas, endpoint)
        if received:
            reader.resume.set()
        jobs.append(asyncio.create_task(tick(review)))
        async with asyncio.timeout(10):
            while not (receipts if received else reader.checking.is_set()):
                if jobs[-1].done():
                    await jobs[-1]
                    pytest.fail('review finished before barrier')
                await asyncio.sleep(.02)
        assert not any(job.done() for job in jobs)
        if received:
            archive.set()
            await jobs[0]
        assert reader.checking.is_set()
        reader.read.clear()
        await check_access(engine, monkeypatch, photo, canvas)
        async with sessions.begin() as db:
            await CanvasAssistant(db, None).reset(canvas, conversation_generation=0)
        with pytest.raises(FileConflict):
            async with sessions.begin() as db:
                await request_file_deletion(db, photo.id, None)
        async with sessions() as db:
            files = build_file_service(db)
            record, uses = await files.get_file(photo.id)
            assert record == photo and {u.usage_kind for u in uses} == {'upload', 'canvas_content'}
            assert (await files.download_file(photo.id)).content == data
        await replace(sessions, canvas, selected)
        reader.resume.set()
        release.set()
        await jobs[-1]
        archive.set()
        await jobs[0]
        async with sessions.begin() as db:
            await CanvasGenerationApprovals(db).record_provider_id(
                access.model_copy(update={"source": "service"}), decision, "remote1")
        await tick(worker)
        await tick(worker)
    finally:
        release.set()
        reader.resume.set()
        archive.set()
        await asyncio.gather(*jobs, return_exceptions=True)
        worker.text_pool.shutdown()
        review.text_pool.shutdown()
    assert len(receipts) == int(received)
    if received:
        _, image = receipts[0]['request']['messages'][1]['content']
        raw_image = base64.b64decode(image['image_url']['url'].split(',')[1])
        assert raw_image == data
    assert calls == [('POST', '/videos'), ('GET', '/videos/remote1'), ('GET', '/videos/remote1/content')]
    async with raw() as db:
        tenant, owner, key = (await db.execute(select(FileItem.tenant_id, FileItem.owner_user_id,
            FileItem.storage_key).where(FileItem.id == photo.id))).one()
        assert (tenant, owner) == ('default', None) and (root / key).read_bytes() == data
    async with sessions() as db:
        assert not (await CanvasAssistant(db, None).history(canvas)).turns
        current = await free_canvas_lifecycle(db).read(canvas)
        assert current.document.cards[0].file_id == selected != photo.id
        for card, expected in [('check', report_id), ('review', 'independent')]:
            reports = await canvas_check_runs(db, None).reports(canvas, card)
            report, = [r for r in reports if r.id == expected]
            assert report.id == expected and report.materials[0].file_id == photo.id
            if card == "review":
                assert report.results[0].outcome == "conforming"
            else:
                execution, = report.executions
                assert not report.results and execution.status == "failed"
                assert execution.reason == "原检查素材已不可用"
        receipt = await CanvasGenerationApprovals(db).read_receipt(access, decision)
        assert receipt.state == 'succeeded'
        output, = receipt.run.nodes[0].outputs
        assert (await build_file_service(db).download_file(output.file_id)).content == b'original-video'
    async with sessions.begin() as db:
        assert await TaskService(db).add_output(
            receipt.admission.task_ids[0], ordinal=0, file_id=output.file_id) is None
    async with sessions() as db:
        assert await CanvasGenerationApprovals(db).read_receipt(access, decision) == receipt
