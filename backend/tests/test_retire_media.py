"""H-05 仅限回环演练。停止旧助手时，原视频受理继续有效。"""
from collections import Counter
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import subprocess
import sys
from threading import Thread

import httpx
import pytest
from sqlalchemy import insert
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.bootstrap import bootstrap_all_registries
from app.core import storage
from app.models.canvas_assistant import CanvasAssistantGeneration, CanvasAssistantSession, CanvasAssistantTurn
from app.scripts.interrupt_execution_queue import require_exclusive
from app.services.approval import ApprovalAccess
from app.services.generation_canvas.approved_generation import CanvasGenerationApprovals
from app.services.generation_canvas.assistant import CanvasAssistant
from app.services.generation_canvas.assistant_review import advance_assistant_reviews
from app.services.generation_canvas.runs import canvas_runs
from app.services.studio.files import build_file_service
from app.services.task_service import utcnow
from app.task_worker import TaskWorker, WorkerLimits
from tests.agent_validation.lab_chain import delayed_archive
from tests.support.tenant import business_sessions
from tests.test_approved_canvas_generation import decide, submit_video_approval
from tests.test_execution_preflight import rehearsal
from tests.test_remote_media_task_events import tick


@pytest.fixture
def videos():
    calls, ready = [], {}

    class Video(BaseHTTPRequestHandler):
        def reply(self, body, mime='application/json'):
            self.send_response(200)
            self.send_header('Content-Type', mime)
            self.end_headers()
            self.wfile.write(body)

        def do_POST(self):
            calls.append(('POST', self.path))
            self.rfile.read(int(self.headers['Content-Length']))
            name = 'remote' + str(len(calls))
            if name == 'remote2':
                ready[name] = b'second-video'
            self.reply(json.dumps({'id': name, 'status': 'queued'}).encode())

        def do_GET(self):
            calls.append(('GET', self.path))
            name = self.path.split('/')[2]
            if self.path.endswith('/content'):
                self.reply(ready[name], 'video/mp4')
            else:
                status = 'completed' if name in ready else 'in_progress'
                self.reply(json.dumps({'status': status}).encode())

    with ThreadingHTTPServer(('127.0.0.1', 0), Video) as server:
        thread = Thread(target=server.serve_forever)
        thread.start()
        try:
            yield f'http://127.0.0.1:{server.server_port}', calls, ready
        finally:
            server.shutdown()
            thread.join()


async def delegate(sessions, endpoint):
    canvas, access, request = await submit_video_approval(sessions, endpoint)
    decision = await decide(sessions, access, request)
    async with sessions.begin() as db:
        snapshot = await CanvasGenerationApprovals(db).read_snapshot(access, request.id)
    return canvas, access, decision.id, request.id, snapshot.revision


async def import_turn(sessions, canvas, decision, request, revision):
    async with sessions.begin() as db:
        db.add(CanvasAssistantSession(canvas_id=canvas, sequence=1))
        await db.flush()
        # 旧库尚无 execution_progress。仅写旧列。
        await db.execute(insert(CanvasAssistantTurn.__table__).values(
            canvas_id=canvas, request_id='old', model_id='assistant', sequence=1,
            text='生成两版并审看', reply='已委托第一版', approval_requests={'generation': request}))
        await db.flush()
        db.add(CanvasAssistantGeneration(canvas_id=canvas, source_id='old', card_id='v', initiator_user_id='admin',
            requested_count=2, expected_revision=revision, state='queued', created_at=utcnow(),
            review_state='waiting', review_request='成片审看',
            input_approval={'versioned': {'1': {'request_id': request, 'decision_id': decision}}}))


@pytest.mark.asyncio
@pytest.mark.skipif(os.getenv('RUN_H05') != '1', reason='requires disposable Docker MySQL')
async def test_stop_delegation_keeps_remote_video(videos, monkeypatch, tmp_path):
    bootstrap_all_registries()
    endpoint, calls, ready = videos
    _, release = delayed_archive(monkeypatch, tmp_path)
    release.set()
    writes = []
    upload = storage.upload_file

    async def save(**kw):
        writes.append(kw['key'])
        await upload(**kw)

    monkeypatch.setattr(storage, 'upload_file', save)
    with rehearsal() as (sql, _, url):
        env = dict(PATH=os.environ['PATH'], DATABASE_URL=url)
        subprocess.run([sys.executable, '-m', 'alembic', 'upgrade', 'c08023000001'], env=env, check=True)
        engine = create_async_engine(url)
        try:
            sessions = await business_sessions(engine)
            raw = async_sessionmaker(engine, expire_on_commit=False)
            async with httpx.AsyncClient(trust_env=False) as client:
                old = TaskWorker(raw, client=client, limits=WorkerLimits(poll=0))
                cases = []
                try:
                    for _ in range(2):
                        cases.append(await delegate(sessions, endpoint))
                        await tick(old)
                finally:
                    old.text_pool.shutdown()
                cases.append(await delegate(sessions, endpoint))
                for canvas, _, decision, request, revision in cases:
                    await import_turn(raw, canvas, decision, request, revision)
                cases = [case[:3] for case in cases]
                assert calls == [('POST', '/videos')] * 2 and set(ready) == {'remote2'} and not writes
                await engine.dispose()
                subprocess.run([sys.executable, '-m', 'app.scripts.migrate_database'], env=env, check=True)
                sql('SET GLOBAL read_only=ON')
                originals = []
                async with raw.begin() as db:
                    await require_exclusive(db)
                async with sessions.begin() as db:
                    for canvas, access, decision in cases:
                        receipt = await CanvasGenerationApprovals(db).read_receipt(access, decision)
                        assert receipt.state == ('pending' if canvas == cases[-1][0] else 'admitted')
                        originals.append(receipt.admission)
                        assistant = CanvasAssistant(db, None)
                        assert not (await assistant.history(canvas)).turns[0].stopped
                        assert (await assistant.stop(canvas, 'old')).stopped
                assert originals[0] and originals[1] and originals[2] is None
                assert not writes
                sql('SET GLOBAL read_only=OFF')
                ready['remote1'] = b'first-video'
                worker = TaskWorker(raw, client=client)
                try:
                    for _ in range(2):
                        async with sessions.begin() as db:
                            for i, (_, access, decision) in enumerate(cases[:2], 1):
                                trusted = ApprovalAccess(scope=access.scope, actor_id='provider-reconciler',
                                                         permissions={'read'}, source='service')
                                await CanvasGenerationApprovals(db).record_provider_id(trusted, decision, f'remote{i}')
                        await tick(worker)
                        await tick(worker)
                        await advance_assistant_reviews(raw, identities=worker.identity_provider, policy=worker.policy)
                        await verify(sessions, cases, originals)
                finally:
                    worker.text_pool.shutdown()
                assert Counter(calls) == Counter([('POST', '/videos')] * 2 + [
                    ('GET', f'/videos/{key}{suffix}') for key in ready for suffix in ('', '/content')])
                assert len(writes) == len(set(writes)) == 2
                assert {(tmp_path / key).read_bytes() for key in writes} == set(ready.values())
        finally:
            await engine.dispose()


async def verify(sessions, cases, originals):
    async with sessions() as db:
        for (canvas, access, decision), original, expected in zip(
                cases, originals, (b"first-video", b"second-video", None), strict=True):
            history = await CanvasAssistant(db, None).history(canvas)
            turn, = history.turns
            assert turn.stopped and turn.generation.state == turn.generation.review.state == 'stopped'
            assert not history.pending_request and not history.queue
            runs = canvas_runs(db, None)
            receipt = await CanvasGenerationApprovals(db).read_receipt(access, decision)
            assert receipt.admission == original
            assert await runs.read_receipt(canvas, receipt.generation_request_id) == original
            assert len((await runs.snapshot(canvas)).runs) == int(bool(original))
            if original:
                assert receipt.state == 'succeeded'
                node, = receipt.run.nodes
                assert [node.task_id] == list(original.task_ids)
                output, = node.outputs
                assert (await build_file_service(db).download_file(output.file_id)).content == expected
            else:
                assert receipt.state == 'cancelled'
