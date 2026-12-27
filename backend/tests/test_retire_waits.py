"""U-06 独占回环旧库。旧回答、排队指令和已批生成均不得在恢复后推进。"""
from datetime import datetime
import json
import os
import subprocess
import sys
from uuid import uuid4

import httpx
import pytest
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.api.identity import get_identity_provider
from app.api.permissions import get_permission_policy
from app.bootstrap import bootstrap_all_registries
from app.models import Chapter, FileItem, Project, Task
from app.models.approval import ApprovalDecision
from app.models.canvas_assistant import CanvasAssistantQueuedMessage, CanvasAssistantSession
from app.models.directing import StoryboardDraft
from app.models.llm import Provider
from app.schemas.canvas_assistant import CanvasAssistantMessage, CanvasAssistantQuestionAnswer
from app.schemas.generation_canvas import CanvasPrecheckRequest, CanvasRunSubmit
from app.services.generation_canvas.generation_inputs import canvas_generation_inputs
from app.services.approval import ApprovalService
from app.services.chapters.storyboard_context import SceneContextEdit, prepare_context
from app.services.chapters.storyboard_generation import start_waiting
from app.services.chapters.storyboards import load_draft, read_draft
from app.services.chat.admission import command_digest
from app.services.generation_canvas.approved_generation import (
    CanvasGenerationApprovals, advance_approved_canvas_generations,
)
from app.services.generation_canvas.assistant import CanvasAssistant
from app.services.generation_canvas.assistant_queue import enqueue_message, pending_queue
from app.services.generation_canvas.runs import canvas_runs
from app.services.generation_canvas.store import CanvasStore
from app.services.task_service import TaskService
from tests.agent_validation.test_retired_batch import ACTIVE, populate
from tests.support.tenant import business_sessions
from tests.test_approved_canvas_generation import decide, submit_video_approval
from tests.test_execution_preflight import SOURCE, inventory, loopback, rehearsal
from tests.test_retire_media import videos  # noqa: F401


def approved_run(tmp_path, args, env, dump):
    """清单在独占窗口外部核对。重复命令必须命中完整后态，不能再写一次。"""
    before = dump(SOURCE)
    plan = subprocess.run([*args, '--plan'], env=env, capture_output=True, text=True)
    assert plan.returncode == 0, plan.stderr
    assert before == dump(SOURCE)
    path = tmp_path / 'approved.json'
    path.write_text(plan.stdout)
    return [*args, '--approved', str(path)]


def reenter(args, env, dump, url):
    subprocess.run(args, env=env, check=True)
    closed = dump(SOURCE)
    report = inventory(url)
    assert not report['blocked']
    assert all(not entry['release'] for group in ('tasks', 'drafts', 'canvases', 'approvals', 'labs')
               for entry in report[group].values())
    subprocess.run(args, env=env, check=True)
    assert closed == dump(SOURCE) and inventory(url) == report


async def setup_old(sessions, endpoint, draft_id, command):
    canvas, access, request = await submit_video_approval(sessions, endpoint)
    decision = await decide(sessions, access, request)
    async with sessions.begin() as db:
        preview = await canvas_generation_inputs(db, None).precheck(canvas, CanvasPrecheckRequest(card_id="v"))
        # 导入旧版自动批准事实，未进入派发。
        (await db.get(ApprovalDecision, decision.id)).source = 'automatic'
        db.add(Project(id='p', name='原项目', style='other'))
        db.add(CanvasAssistantSession(canvas_id=canvas))
        await db.flush()
        db.add(Chapter(id='c', project_id='p', index=1, title='合成'))
        if command:
            db.add(CanvasAssistantQueuedMessage(
                canvas_id=canvas, request_id=command.request_id, position=1, state='queued',
                request_digest=command_digest(command), command={**command.model_dump(mode='json'), '_owner': 'admin'}))
        await db.flush()
        scenes = [dict(id=key, title=key, span=dict(start=i, end=i+1)) for i, key in enumerate(('open', 'answered'))]
        questions = {s['id']: dict(**s['span'], options=['甲']) for s in scenes}
        db.add(StoryboardDraft(id=draft_id.hex, chapter_id='c', revision=3, name='原稿', stage='configure',
                               raw_text='他她', scenes=scenes, waiting_authorizations=['open', 'answered'],
                               adopted_understanding={'questions': questions},
                               contexts={'answered': {'decisions': {'answered': {'blank': True}}}}))
    return canvas, access, request.id, decision.id, preview.preview_token


@pytest.mark.asyncio
@pytest.mark.skipif(os.getenv('RUN_U06') != '1', reason='requires disposable Docker MySQL')
async def test_retire_waits(loopback, tmp_path):
    bootstrap_all_registries()
    draft_id = uuid4()
    command = CanvasAssistantMessage(request_id='old', text='旧指令')
    with rehearsal() as (sql, dump, url):
        env = dict(PATH=os.environ['PATH'], DATABASE_URL=url)
        subprocess.run([sys.executable, '-m', 'alembic', 'upgrade', 'c08023000001'], env=env, check=True)
        engine = create_async_engine(url)
        try:
            sessions = await business_sessions(engine)
            canvas, access, request, decision, token = await setup_old(sessions, loopback[0], draft_id, command)
            await engine.dispose()
            subprocess.run([sys.executable, '-m', 'app.scripts.migrate_database'], env=env, check=True)
            async with sessions() as db:
                original = await CanvasStore(db, None).read(canvas)
                old = read_draft(await load_draft(db, 'p', 'c', draft_id))
                assert old.revision == 3 and 'open' not in old.contexts
                assert old.contexts['answered'].decisions['answered'].blank
                assert len(await pending_queue(db, canvas)) == 1
                assert (await CanvasGenerationApprovals(db).read_receipt(access, decision)).state == 'pending'
                assert not await db.scalar(select(Task.id))
            await engine.dispose()
            sql('SET GLOBAL read_only=ON')
            args = [sys.executable, '-m', 'app.scripts.retire_waits', draft_id.hex, '3', canvas, 'old', request]
            maintenance = dict(PATH=os.environ['PATH'], JELLYFISH_STORYBOARD_COPY_URL=url)
            bad = subprocess.run([*args[:-1], 'changed', '--plan'], env=maintenance, capture_output=True)
            assert b'changed' in bad.stderr and bad.returncode
            stale_args = args.copy()
            stale_args[4] = '2'
            mismatch = subprocess.run([*stale_args, "--plan"], env=maintenance, capture_output=True)
            assert mismatch.returncode and '请复核分镜修订' in mismatch.stderr.decode()
            approved = approved_run(tmp_path, args, maintenance, dump)
            original_report = inventory(url)
            async with sessions.begin() as db:
                extra = await canvas_generation_inputs(db, None).precheck(canvas, CanvasPrecheckRequest(card_id="v"))
            await engine.dispose()
            assert extra.preview_token != token
            previews = inventory(url)['canvases'][canvas]['previews']
            assert len(previews) == 2 and original_report['canvases'][canvas]['previews'].items() <= previews.items()
            changed = dump(SOURCE)
            drift = subprocess.run(approved, env=maintenance, capture_output=True, text=True)
            assert drift.returncode and '清单' in drift.stderr and dump(SOURCE) == changed
            approved = approved_run(tmp_path, args, maintenance, dump)
            reenter(approved, maintenance, dump, url)
            assert 'queue:old:removed' in inventory(url)['canvases'][canvas]['keep']
            # 已完成后又出现预检，重入不得顺带解除它。
            async with sessions.begin() as db:
                fresh = await canvas_generation_inputs(db, None).precheck(canvas, CanvasPrecheckRequest(card_id="v"))
                assert fresh.preview_token not in (token, extra.preview_token)
            await engine.dispose()
            changed = dump(SOURCE)
            rejected = subprocess.run(approved, env=maintenance, capture_output=True, text=True)
            assert rejected.returncode and '清单' in rejected.stderr and dump(SOURCE) == changed
            sql('SET GLOBAL read_only=OFF')
            for _ in range(2):
                await advance_approved_canvas_generations(async_sessionmaker(engine),
                    identities=get_identity_provider(), policy=get_permission_policy())
                async with sessions() as db:
                    await CanvasAssistant(db, None).drain_queue(canvas, 0)
                    row = await load_draft(db, 'p', 'c', draft_id)
                    draft = read_draft(row)
                    assert draft.revision == 4 and draft.contexts == old.contexts
                    assert draft.adopted_understanding == old.adopted_understanding
                    current = await CanvasStore(db, None).read(canvas)
                    assert current.document == original.document and current.revision == original.revision
                    assert not row.waiting_authorizations
                    for scene in ('open', 'answered'):
                        edit = SceneContextEdit(revision=3, scene_id=scene, scope='decision',
                                                question_id=scene, decision={'target': '甲'})
                        with pytest.raises(HTTPException) as stale:
                            await prepare_context(db, 'p', row, draft, edit)
                        assert stale.value.status_code == 409
                    await start_waiting(db, 'p', row)
                    session = await db.get(CanvasAssistantSession, canvas)
                    assert (await enqueue_message(db, session, command, [])).state == 'removed'
                    for changed in (
                        dict(text='另一份正文'),
                        dict(canvas_references=[dict(canvas_id='other', card_ids=['target'])]),
                        dict(attachment_file_ids=['other-file']),
                    ):
                        altered = CanvasAssistantMessage.model_validate({**command.model_dump(), **changed})
                        with pytest.raises(HTTPException) as conflict:
                            await enqueue_message(db, session, altered, [])
                        assert conflict.value.status_code == 409 and conflict.value.detail == 'Queue request already used'
                    with pytest.raises(HTTPException) as inactive:
                        await enqueue_message(db, session, command.model_copy(update={'request_id': 'new'}), [])
                    assert inactive.value.status_code == 409 and inactive.value.detail == 'No active assistant turn'
                    assert not await pending_queue(db, canvas)
                    assert (await ApprovalService(db).read_decision(access, decision)).source == 'automatic'
                    receipt = await CanvasGenerationApprovals(db).read_receipt(access, decision)
                    assert receipt.state == 'cancelled' and not receipt.admission
                    for request_id in (receipt.generation_request_id, 'new'):
                        with pytest.raises(HTTPException) as expired:
                            await canvas_runs(db, None).submit(canvas, CanvasRunSubmit(
                                request_id=request_id, preview_token=token))
                        assert expired.value.detail['code'] == 'PREVIEW_STALE'
                    assert not (await canvas_runs(db, None).snapshot(canvas)).runs
                    await db.commit()
                    assert not await db.scalar(select(Task.id))
            assert not loopback[1]
        finally:
            await engine.dispose()


@pytest.fixture
def question_provider():
    from http.server import ThreadingHTTPServer
    from threading import Thread
    from tests.agent_validation.controlled import provider
    calls = []
    tool = dict(id='ask', type='function', function=dict(name='ask_canvas_question',
                arguments='{"question":"采用哪种情绪？","options":["紧张","平静"]}'))
    with ThreadingHTTPServer(('127.0.0.1', 0), provider(calls, iter([([tool], 'tool_calls')]))) as server:
        thread = Thread(target=server.serve_forever)
        thread.start()
        try:
            yield f'http://127.0.0.1:{server.server_port}', calls
        finally:
            server.shutdown()
            thread.join()


async def ask(sessions, canvas, queued):
    from app.models.llm import Model, ModelSettings
    command = CanvasAssistantMessage(request_id='question', text='选择情绪')
    async with sessions.begin() as db:
        provider = await db.scalar(select(Provider.id).where(Provider.id != 'video-local'))
        db.add(Model(id='text', name='gpt-4o', provider_id=provider,
                     category='text', capability_profile={'tool_calling': {'declaration': 'supported'}}))
        await db.flush()
        db.add(ModelSettings(default_text_model_id='text'))
    async with sessions() as db:
        exchange = await CanvasAssistant(db, None).send(canvas, command)
        await db.commit()
        assert exchange.question
    async with sessions.begin() as db:
        session = await db.get(CanvasAssistantSession, canvas)
        assert session.pending_checkpoint and session.pending_request['question']
        assert (await enqueue_message(db, session, queued, [])).state == 'queued'
    return command, exchange.question.id


@pytest.mark.asyncio
@pytest.mark.skipif(os.getenv('RUN_U06') != '1', reason='requires disposable Docker MySQL')
async def test_mixed_waits(question_provider, tmp_path, videos):
    bootstrap_all_registries()
    draft = uuid4()
    command = CanvasAssistantMessage(request_id='old', text='原排队')
    endpoint, calls = question_provider
    with rehearsal() as (sql, dump, url):
        env = dict(os.environ, DATABASE_URL=url)
        subprocess.run([sys.executable, '-m', 'alembic', 'upgrade', 'c08023000001'], env=env, check=True)
        engine = create_async_engine(url)
        try:
            sessions = await business_sessions(engine)
            canvas, access, request, decision, token = await setup_old(sessions, endpoint, draft, None)
            async with engine.begin() as connection:
                await connection.run_sync(populate)
            video_endpoint, deliveries, _ = videos
            with httpx.Client(base_url=video_endpoint, trust_env=False) as client:
                remote = client.post('/videos', json={'prompt': '保留视频'}).json()
            assert remote == {'id': 'remote1', 'status': 'queued'}
            chapters = ['legacy', 'running', 'expired']
            active = [*chapters, *ACTIVE]
            done = ['finished', 'cancelled', 'failed']
            async with sessions.begin() as db:
                db.add(FileItem(id='photo', name='保留原图', type='image', storage_key='unchanged'))
                db.add(Provider(id='video-local', provider_key='openai', name='视频',
                                base_url=video_endpoint, api_key='isolated-test'))
                await db.flush()
                db.add(Task(id='video', initiator_user_id='admin', project_id='p',
                            kind='video_generation', target_type='directing_video', target_id='c',
                            provider_id='video-local', provider_task_id=remote['id'], status='running', stage='running'))
                for key in chapters + done:
                    state = {'legacy': 'queued', 'expired': 'running', 'finished': 'succeeded'}.get(key, key)
                    db.add(Task(id=key, initiator_user_id='admin', project_id='p', target_id='c',
                                target_type='chapter_analysis', kind='chapter_analysis', status=state, stage=state,
                                worker_instance_id='old' if state == 'running' else None,
                                deadline_at=datetime(2001, 1, 1) if key == 'expired' else None,
                                result={'text': '保留'}, storyboard_interaction={'resume': {'step': 7}}))
            await engine.dispose()
            subprocess.run([sys.executable, '-m', 'app.scripts.migrate_database'], env=env, check=True)
            question, question_id = await ask(sessions, canvas, command)
            assert len(calls) == 1
            await engine.dispose()
            sql('SET GLOBAL read_only=ON')
            maintenance = dict(os.environ, JELLYFISH_STORYBOARD_COPY_URL=url)
            args = [sys.executable, '-m', 'app.scripts.retire_waits', draft.hex, '3', canvas, 'old', request]
            report = inventory(url)['canvases'][canvas]
            assert 'verify_pending_turn' in report['block'] and report['pending'] == 'question'
            full = [*args, '--pending', question.request_id, '--tasks', *active]
            for extra in ([None], [''], ['  '], ['open', None], ['extra']):
                sql(f"UPDATE storyboard_drafts SET waiting_authorizations='{json.dumps(extra)}' WHERE id='draft'", SOURCE)
                before = dump(SOURCE)
                rejected = subprocess.run([*full, '--plan'], env=maintenance, capture_output=True, text=True)
                assert rejected.returncode and 'scope changed' in rejected.stderr and dump(SOURCE) == before, extra
                item = inventory(url)['drafts']['draft']
                assert item['block'] == ([] if extra == ['extra'] else ['verify_authorization'])
            sql("UPDATE storyboard_drafts SET waiting_authorizations=NULL WHERE id='draft'", SOURCE)
            sql("UPDATE tasks SET provider_task_id=NULL WHERE id='video'", SOURCE)
            before = dump(SOURCE)
            unknown = subprocess.run([*full, '--plan'], env=maintenance, capture_output=True, text=True)
            assert unknown.returncode and '未核实旧队列' in unknown.stderr and dump(SOURCE) == before
            sql("UPDATE tasks SET provider_task_id='remote1' WHERE id='video'", SOURCE)
            # 未核清的调用不能因本轮已有问题就视为完成。
            async with sessions.begin() as db:
                session = await db.get(CanvasAssistantSession, canvas)
                original = session.pending_request
                progress = original['execution_progress']
                session.pending_request = {**original, 'execution_progress': {**progress, 'pending_tasks': ['unknown']}}
            await engine.dispose()
            before = dump(SOURCE)
            unresolved = subprocess.run([*full, '--plan'], env=maintenance, capture_output=True, text=True)
            assert unresolved.returncode and '未决外发' in unresolved.stderr and dump(SOURCE) == before
            async with sessions.begin() as db:
                (await db.get(CanvasAssistantSession, canvas)).pending_request = original
            await engine.dispose()
            before = dump(SOURCE)
            for missing in (['--tasks', *active], ['--pending', question.request_id, '--tasks', 'legacy']):
                partial = subprocess.run([*args, *missing, '--plan'], env=maintenance, capture_output=True, text=True)
                assert partial.returncode and dump(SOURCE) == before
            approved = approved_run(tmp_path, full, maintenance, dump)
            plan_text = (tmp_path / 'approved.json').read_text()
            assert token not in plan_text and command.text not in plan_text
            plan = json.loads(plan_text)
            assert plan['before'] != plan['after']
            # 已知对象的同号正文漂移也必须整批拒绝，即使普通盘点的状态未变。
            sql("UPDATE tasks SET result=JSON_OBJECT('text','changed') WHERE id='finished'", SOURCE)
            changed = dump(SOURCE)
            rejected = subprocess.run(approved, env=maintenance, capture_output=True, text=True)
            assert rejected.returncode and '清单' in rejected.stderr and dump(SOURCE) == changed
            async with sessions.begin() as db:
                (await db.get(Task, 'finished')).result = {'text': '保留'}
            await engine.dispose()
            approved = approved_run(tmp_path, full, maintenance, dump)
            path = tmp_path / 'approved.json'
            reviewed = path.read_text()
            broken = json.loads(reviewed)
            broken['after']['tasks'] = []
            path.write_text(json.dumps(broken))
            changed = dump(SOURCE)
            rejected = subprocess.run(approved, env=maintenance, capture_output=True, text=True)
            assert rejected.returncode and '清单' in rejected.stderr and dump(SOURCE) == changed
            path.write_text(reviewed)
            reenter(approved, maintenance, dump, url)
            sql('SET GLOBAL read_only=OFF')
            await advance_approved_canvas_generations(async_sessionmaker(engine),
                identities=get_identity_provider(), policy=get_permission_policy())
            async with sessions() as db:
                assert (await CanvasGenerationApprovals(db).read_receipt(access, decision)).state == 'cancelled'
                assert (await ApprovalService(db).read_decision(access, decision)).source == 'automatic'
                row = await load_draft(db, 'p', 'c', draft)
                await start_waiting(db, 'p', row)
                assert read_draft(row).contexts['answered'].decisions['answered'].blank
                assert not row.waiting_authorizations
                assert (await db.get(FileItem, 'photo')).storage_key == 'unchanged'
                assert (await db.get(StoryboardDraft, 'draft')).stage == 'editing'
                assert (await db.get(Task, 'one')).result == {'receipt': '局部成果'}
                assert (await db.get(Task, 'other')).result == {'receipt': '独立成果'}
                video = await db.get(Task, 'video')
                assert (video.status, video.provider_task_id) == ('running', 'remote1')
                with httpx.Client(base_url=video_endpoint, trust_env=False) as client:
                    assert client.get('/videos/' + video.provider_task_id).json()['status'] == 'in_progress'
                assert deliveries == [('POST', '/videos'), ('GET', '/videos/remote1')]
                for key in active:
                    assert not await TaskService(db).claim(key, worker_id='next')
                    interrupted = await db.get(Task, key)
                    assert interrupted.error_code == 'upgrade_interrupted' and not interrupted.worker_instance_id
                for key in done:
                    finished = await db.get(Task, key)
                    assert finished.status == ('succeeded' if key == 'finished' else key)
                    assert finished.result == {'text': '保留'}
                assistant = CanvasAssistant(db, None)
                await assistant.drain_queue(canvas, 0)
                history = await assistant.history(canvas)
                assert not history.pending_request and not history.pending_question and not history.queue
                events = await assistant.events(canvas, 0)
                assert [event.type for event in events][-2:] == ['turn.completed', 'queue.removed']
                assert history.turns[-1].stopped and history.turns[-1].text == question.text
                assert (await assistant.send(canvas, question)).request_id == question.request_id
                with pytest.raises(HTTPException) as stale:
                    await assistant.answer(canvas, question.request_id,
                                           CanvasAssistantQuestionAnswer(question_id=question_id, answer='紧张'))
                assert stale.value.status_code == 409
                with pytest.raises(HTTPException) as retry:
                    await assistant.send(canvas, CanvasAssistantMessage(
                        request_id='linked', text=question.text, retry=dict(source_request_id='question', mode='linked')))
                assert retry.value.status_code == 409
                assert (await enqueue_message(db, await db.get(CanvasAssistantSession, canvas), command, [])).state == 'removed'
                with pytest.raises(HTTPException) as expired:
                    await canvas_runs(db, None).submit(canvas, CanvasRunSubmit(request_id='old', preview_token=token))
                assert expired.value.detail['code'] == 'PREVIEW_STALE'
                assert not await db.scalar(select(Task.id).where(Task.id.not_in(active + done + ['other', 'video'])))
            assert len(calls) == 1
        finally:
            await engine.dispose()
