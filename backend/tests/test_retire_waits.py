"""U-06 独占回环旧库。旧回答、排队指令和已批生成均不得在恢复后推进。"""
import os
import subprocess
import sys
from uuid import uuid4

import pytest
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.api.identity import get_identity_provider
from app.api.permissions import get_permission_policy
from app.bootstrap import bootstrap_all_registries
from app.models import Chapter, Project, Task
from app.models.approval import ApprovalDecision
from app.models.canvas_assistant import CanvasAssistantQueuedMessage, CanvasAssistantSession
from app.models.directing import StoryboardDraft
from app.schemas.canvas_assistant import CanvasAssistantMessage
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
from tests.support.tenant import business_sessions
from tests.test_approved_canvas_generation import decide, submit_video_approval
from tests.test_execution_preflight import loopback, rehearsal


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
async def test_retire_waits(loopback):
    bootstrap_all_registries()
    draft_id = uuid4()
    command = CanvasAssistantMessage(request_id='old', text='旧指令')
    with rehearsal() as (sql, _, url):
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
            bad = subprocess.run([*args[:-1], 'changed'], env=maintenance, capture_output=True)
            assert b'changed' in bad.stderr and bad.returncode
            stale_args = args.copy()
            stale_args[4] = '2'
            mismatch = subprocess.run(stale_args, env=maintenance, capture_output=True)
            assert mismatch.returncode and '请复核分镜修订' in mismatch.stderr.decode()
            subprocess.run(args, env=maintenance, check=True)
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
