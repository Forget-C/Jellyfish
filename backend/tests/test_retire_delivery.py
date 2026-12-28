"""H-03 隔离升级后查回编辑、布局并解除未交付占位。"""
import os
import subprocess
import sys
from uuid import UUID, uuid4

import pytest
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.api.identity import get_identity_provider
from app.api.permissions import get_permission_policy
from app.bootstrap import bootstrap_all_registries
from app.models import Chapter, Project
from app.models.canvas_assistant import CanvasAssistantSession, CanvasAssistantTurn
from app.models.directing import StoryboardDraft
from app.models.llm import Provider
from app.schemas.generation_canvas import CanvasCreate, CanvasSave, TextContentCard
from app.services.approval import ApprovalAccess, ApprovalScope, ApprovalService
from app.services.chapters.storyboard_generation import generation_target
from app.services.chapters.storyboards import load_draft, read_draft
from app.services.generation_canvas.approved_edits import CanvasEditApprovals, advance_approved_canvas_edits
from app.services.generation_canvas.assistant_layout import decide_assistant_layout, issue_canvas_layout_approval
from app.services.generation_canvas.edits import CanvasEditGroup, canvas_edits
from app.services.generation_canvas.lifecycle import free_canvas_lifecycle
from app.services.generation_canvas.store import CanvasStore
from tests.support.tenant import business_sessions
from tests.test_execution_preflight import loopback, rehearsal


async def approved(db, written, imports):
    canvas = await free_canvas_lifecycle(db).create_free(CanvasCreate(name='旧画布'))
    edits = canvas_edits(db, None)
    plan = await edits.preview(canvas.id, [CanvasEditGroup(id='one', cards=[TextContentCard(id='shot', text='门')])])
    access = ApprovalAccess(scope=ApprovalScope(kind='canvas', id=canvas.id), actor_id='operator',
                            permissions={'submit', 'read', 'decide'})
    request = await CanvasEditApprovals(db).submit(access, None, plan, object_id='old', version='v1',
                                                   idempotency_key='submit')
    decision = await ApprovalService(db).decide(access, request.id, version='v1', group_ids=('one',),
                                                action='approve', idempotency_key='approve')
    key = 'approved:' + CanvasStore.command_digest({'decision': decision.id, 'group': 'one'})
    if written:
        # 原编辑事务已提交，但未收到上层执行回执。用户随后修改了同一卡片。
        await edits.submit(plan, request_id=key, group_ids=('one',))
        doc = (await free_canvas_lifecycle(db).read(canvas.id)).document
        doc.cards[0].text = '手改'
        await edits.save(canvas.id, CanvasSave(request_id='editor', expected_revision=1, document=doc.model_dump()))
        db.add(CanvasAssistantSession(canvas_id=canvas.id, sequence=1))
        await db.flush()
        turn = CanvasAssistantTurn(canvas_id=canvas.id, request_id='move', sequence=1, text='移动', reply='确认',
            model_id='local', layout=dict(before={'shot': dict(x=0, y=0)}, group_membership={'shot': None},
                                         placement=dict(kind='move', positions={'shot': dict(x=5, y=9)})))
        # 旧表没有 execution_progress。用旧列导入已经认领的编辑器事实。
        await issue_canvas_layout_approval(db, turn)
        await ApprovalService(db).decide(access, turn.approval_requests['layout'], version='move',
            group_ids=('layout',), action='approve', idempotency_key='layout:move:approve')
        imports.append(dict(
            canvas_id=canvas.id, request_id='move', sequence=1, model_id='local', text=turn.text, reply=turn.reply,
            approval_requests=turn.approval_requests, layout={**turn.layout, 'state': 'executing'}))
    return access, decision, key


async def seed(sessions, endpoint, draft, imports):
    async with sessions.begin() as db:
        db.add(Provider(id='local', provider_key='openai', name='local', base_url=endpoint, api_key='synthetic'))
        db.add(Project(id='p', name='项目', style='other'))
        await db.flush()
        db.add(Chapter(id='c', project_id='p', index=1, title='原章'))
        await db.flush()
        row = StoryboardDraft(id=draft.hex, chapter_id='c', revision=3, stage='configure', name='旧稿',
                              raw_text='门', scenes=[dict(id='one', title='门', span=dict(start=0, end=1))])
        db.add(row)
        await db.flush()
        placeholder = await generation_target(db, 'p', 'c', row, read_draft(row))
        protected = StoryboardDraft(id=uuid4().hex, chapter_id='c', revision=3, stage='configure', name='保留稿',
                                    raw_text='门', scenes=row.scenes)
        db.add(protected)
        await db.flush()
        target = await generation_target(db, 'p', 'c', protected, read_draft(protected))
        db.add(CanvasAssistantSession(canvas_id=target.id))
        return placeholder.id, (protected.id, target.id), [await approved(db, written, imports) for written in (False, True)]


@pytest.mark.asyncio
@pytest.mark.skipif(os.getenv('RUN_H03') != '1', reason='requires disposable Docker MySQL')
async def test_retire_delivery(loopback):
    bootstrap_all_registries()
    draft = uuid4()
    with rehearsal() as (sql, _, url):
        env = dict(PATH=os.environ['PATH'], DATABASE_URL=url)
        subprocess.run([sys.executable, '-m', 'alembic', 'upgrade', 'c08023000001'], env=env, check=True)
        engine = create_async_engine(url)
        try:
            sessions = await business_sessions(engine)
            imports = []
            placeholder, protected, cases = await seed(sessions, loopback[0], draft, imports)
            async with engine.begin() as connection:
                await connection.execute(CanvasAssistantTurn.__table__.insert(), imports)
            await engine.dispose()
            subprocess.run([sys.executable, '-m', 'app.scripts.migrate_database'], env=env, check=True)
            async with sessions() as db:
                for access, decision, key in cases:
                    assert not await CanvasEditApprovals(db).read_receipts(access, decision.id)
                assert (await read_old(db, draft)).canvas_id == placeholder
                original = await canvas_edits(db, None).read_receipt(access.scope.id, key)
                assert original.revision == 1
            await engine.dispose()
            sql('SET GLOBAL read_only=ON')
            args = [sys.executable, '-m', 'app.scripts.retire_delivery', '--placeholder', draft.hex, placeholder,
                    *(item.id for _, item, _ in cases)]
            maintenance = dict(PATH=os.environ['PATH'], JELLYFISH_STORYBOARD_COPY_URL=url)
            refused = subprocess.run([*args[:4], *protected, *args[6:]], env=maintenance, capture_output=True)
            assert refused.returncode and '占位仍有引用' in refused.stderr.decode()
            result = subprocess.run(args, env=maintenance, capture_output=True)
            assert not result.returncode, result.stderr.decode()
            assert b'move' in result.stdout and b'unknown' in result.stdout
            sql('SET GLOBAL read_only=OFF')
            for _ in range(2):
                await advance_approved_canvas_edits(async_sessionmaker(engine),
                    identities=get_identity_provider(), policy=get_permission_policy())
                async with sessions.begin() as db:
                    for written, (access, decision, key) in enumerate(cases):
                        stored = await free_canvas_lifecycle(db).read(access.scope.id)
                        assert stored.revision == 2 * written
                        assert [(c.id, c.text) for c in stored.document.cards] == ([('shot', '手改')] if written else [])
                        assert (await ApprovalService(db).read_decision(access, decision.id)).action == 'approve'
                        receipt, = await CanvasEditApprovals(db).read_receipts(access, decision.id)
                        assert receipt.state == ('applied' if written else 'failed')
                        saved = await canvas_edits(db, None).read_receipt(access.scope.id, key)
                        if written:
                            assert receipt.canvas_revision == 1 and saved == original
                            layout, granted = await decide_assistant_layout(db, None, access.scope.id, 'move', 'claim')
                            assert layout.state == 'executing' and not granted
                        else:
                            assert saved is None and receipt.diagnostic.code == 'APPROVAL_EXPIRED'
                    retained = await read_old(db, UUID(protected[0]))
                    assert retained.canvas_id == protected[1] and retained.revision == 3
                    current = await read_old(db, draft)
                    assert current.canvas_id is None and current.revision == 4 and current.raw_text == '门'
            assert not loopback[1]
        finally:
            await engine.dispose()


async def read_old(db, draft):
    return read_draft(await load_draft(db, 'p', 'c', draft))
