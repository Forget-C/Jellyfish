"""H-01、H-03 旧交付结束后，正式作品和人工编排可独立编辑。"""
from hashlib import sha256
import os
import subprocess
import sys
from uuid import uuid4

import pytest
from sqlalchemy.ext.asyncio import create_async_engine

from app.bootstrap import bootstrap_all_registries
from app.models import Chapter, Project
from app.models.llm import Model, ModelSettings, Provider
from app.schemas.generation_canvas import CanvasCreate, CanvasSave, GenerationCanvasGroup, TextContentCard
from app.services.approval import ApprovalAccess, ApprovalScope, ApprovalService
from app.services.chapters.canvases import create_chapter_canvas, delivered_store
from app.services.chapters.history import archive, receipt
from app.services.chapters.storyboards import DivisionEdit, load_draft, read_draft, save_division
from app.services.generation_canvas.approved_edits import CanvasEditApprovals
from app.services.generation_canvas.edits import CanvasEditGroup, canvas_edits
from app.services.generation_canvas.lifecycle import free_canvas_lifecycle
from app.services.generation_canvas.store import CanvasStore
from tests.chapter_save import save_chapter
from tests.directing.test_api import client_for
from tests.support.tenant import business_sessions
from tests.test_execution_preflight import loopback, rehearsal


CHAPTER = '/api/v1/studio/chapters/work'
TEXT = '门开。灯灭。'


def data(response):
    assert response.is_success, response.text
    return response.json()['data']


async def candidate(db, written):
    canvas = await free_canvas_lifecycle(db).create_free(CanvasCreate(name='旧交付'))
    access = ApprovalAccess(scope=ApprovalScope(kind='canvas', id=canvas.id), actor_id='operator',
                            permissions={'submit', 'read', 'decide'})
    edits = canvas_edits(db, None)

    async def decide(key, action):
        plan = await edits.preview(canvas.id, [CanvasEditGroup(id=key, cards=[TextContentCard(id=key, text='原提议')])])
        request = await CanvasEditApprovals(db).submit(access, None, plan, object_id=key, version='v1',
                                                       idempotency_key='submit-' + key)
        decision = await ApprovalService(db).decide(access, request.id, version='v1', group_ids=(key,),
                                                   action=action, idempotency_key=action + key)
        return plan, decision

    plan, decision = await decide('one', 'approve')
    key = 'approved:' + CanvasStore.command_digest({'decision': decision.id, 'group': 'one'})
    rejected = None
    if written:
        await edits.submit(plan, request_id=key, group_ids=('one',))
        doc = (await free_canvas_lifecycle(db).read(canvas.id)).document
        doc.cards[0].text = '手改'
        await edits.save(canvas.id, CanvasSave(request_id='editor', expected_revision=1, document=doc.model_dump()))
        _, rejected = await decide('two', 'reject')
    return access, decision, key, rejected


async def prepare(sessions, endpoint, plan, draft, request):
    async with sessions.begin() as db:
        db.add(Provider(id='local', provider_key='openai', name='local', base_url=endpoint, api_key='synthetic'))
        await db.flush()
        db.add(Model(id='text', name='text', category='text', provider_id='local'))
        await db.flush()
        db.add(ModelSettings(id=1, default_text_model_id='text'))
        db.add(Project(id='p', name='项目', style='other'))
    async with client_for(sessions) as api:
        data(await api.post('/api/v1/studio/chapters', json=dict(
            id='work', project_id='p', index=1, title='暗室', raw_text='门开。')))
        preview = data(await api.post(CHAPTER + '/source-preview', json=dict(raw_text=TEXT)))
        items = [dict(id='a', kind='action', text='木门缓缓打开。'), dict(id='b', kind='action', text='灯灭。')]
        data(await save_chapter(api, CHAPTER, json=dict(
            request_id='revision', raw_text=TEXT, source_choice=dict(token=preview['token'], settings=[]),
            structured_script=dict(scenes=[dict(id='room', location='暗室', items=items)]),
            confirm_script_basis=True)))
        # 导入旧稿已确认的无人场景身份依据，另存历史，不改写原保存回执。
        async with sessions.begin() as db:
            row = await db.get(Chapter, 'work')
            row.structured_script = dict(row.structured_script, identity_basis=dict(status='confirmed', assignments=[]))
            await archive(db, row, decision=True)
        chapter = data(await api.get(CHAPTER))
        base = dict(name='局部采用', basis_version=chapter['basis_version'], edit_token=str(uuid4()))
        data(await api.put(plan, json=dict(base, revision=0)))
        shot = dict(id=str(uuid4()), item_ids=['a'], intent='开门', duration=4, picture='木门打开',
                    sound='', technique='近景', limit_seconds=None)
        data(await api.put(plan, json=dict(base, revision=1, add_shot=shot)))
        rejected = dict(shot, id=str(uuid4()), item_ids=['b'], duration=-1, picture='未通过')
        assert (await api.put(plan, json=dict(base, revision=2, add_shot=rejected))).status_code == 422
    async with sessions.begin() as db:
        await save_division(db, 'p', 'work', draft, DivisionEdit(
            revision=0, source_version=sha256(TEXT.encode()).hexdigest(), stage='configure',
            scenes=[dict(id='one', title='手改门景', span=dict(start=0, end=3)),
                    dict(id='two', title='灯灭', span=dict(start=3, end=6), selected=False)]))
        canvas = await create_chapter_canvas(db, 'p', 'work', request)
        doc = canvas.document
        doc.cards.extend([TextContentCard(id='close', text='门把手特写'), TextContentCard(id='sound', text='轻响')])
        doc.groups.append(GenerationCanvasGroup(id='manual', name='手工编排', card_ids=['sound', 'close']))
        await canvas_edits(db, 'p').save(canvas.id, CanvasSave(
            request_id='arrange', expected_revision=canvas.revision, document=doc.model_dump()))
        cases = [await candidate(db, written) for written in (False, True)]
    return canvas.id, cases


async def reopen(sessions, plan, draft, canvas, cases):
    async with client_for(sessions) as api:
        chapter = data(await api.get(CHAPTER))
        history = data(await api.get(CHAPTER + '/history'))
        saved = data(await api.get(plan))
    async with sessions.begin() as db:
        original = await receipt(db, 'work', 'revision')
        division = read_draft(await load_draft(db, 'p', 'work', draft))
        store = await delivered_store(db, 'p', 'work', canvas)
        current = await store.read(canvas)
        deliveries = []
        for access, _, key, rejected in cases:
            if rejected:
                assert (await ApprovalService(db).read_decision(access, rejected.id)).action == 'reject'
            target = access.scope.id
            deliveries.append((await free_canvas_lifecycle(db).read(target),
                               await canvas_edits(db, None).read_receipt(target, key)))
    return chapter, history, saved, original, division, current, deliveries


@pytest.mark.asyncio
@pytest.mark.skipif(os.getenv('RUN_H01') != '1', reason='requires disposable Docker MySQL')
async def test_retained_works(loopback):
    bootstrap_all_registries()
    plan = CHAPTER + '/shooting-plans/' + str(uuid4())
    draft, request = uuid4(), uuid4()
    with rehearsal() as (sql, _, url):
        env = dict(PATH=os.environ['PATH'], DATABASE_URL=url)
        subprocess.run([sys.executable, '-m', 'alembic', 'upgrade', 'c08023000001'], env=env, check=True)
        engine = create_async_engine(url)
        try:
            sessions = await business_sessions(engine)
            canvas, cases = await prepare(sessions, loopback[0], plan, draft, request)
            args = sessions, plan, draft, canvas, cases
            before = await reopen(*args)
            chapter, history, saved, original, division, current, deliveries = before
            assert [row['raw_text'] for row in history] == [TEXT, TEXT, '门开。']
            assert chapter['structured_script']['source_text'] == original.raw_text == TEXT
            assert chapter['structured_script']['scenes'][0]['items'][0]['text'] == '木门缓缓打开。'
            assert saved['revision'] == 2 and division.revision == current.revision == 1
            assert [shot['item_ids'] for shot in saved['shots']] == [['a']]
            assert division.raw_text == TEXT and [scene.selected for scene in division.scenes] == [True, False]
            assert current.document.fixed_source.chapter_version == division.source_version
            assert current.document.fixed_source.card_id == current.document.cards[0].id
            assert current.document.cards[0].text == TEXT
            assert current.document.groups[0].card_ids == ['sound', 'close']
            assert deliveries[0][1] is None and not deliveries[0][0].document.cards
            assert [card.id for card in deliveries[1][0].document.cards] == ['one']
            assert deliveries[1][1].revision == 1 and deliveries[1][0].document.cards[0].text == '手改'
            async with sessions.begin() as db:
                for access, decision, _, _ in cases:
                    assert not await CanvasEditApprovals(db).read_receipts(access, decision.id)
            await engine.dispose()
            subprocess.run([sys.executable, '-m', 'app.scripts.migrate_database'], env=env, check=True)
            sql('SET GLOBAL read_only=ON')
            subprocess.run([sys.executable, '-m', 'app.scripts.retire_delivery', *(d.id for _, d, _, _ in cases)],
                           env=dict(PATH=os.environ['PATH'], JELLYFISH_STORYBOARD_COPY_URL=url), check=True)
            sql('SET GLOBAL read_only=OFF')
            assert await reopen(*args) == before
            async with sessions.begin() as db:
                for (access, decision, _, _), state in zip(cases, ('failed', 'applied')):
                    outcome, = await CanvasEditApprovals(db).read_receipts(access, decision.id)
                    assert outcome.state == state
                replay = await create_chapter_canvas(db, 'p', 'work', request)
                assert replay == current
                replay.document.cards[-1].text = '门轴轻响'
                await canvas_edits(db, 'p').save(canvas, CanvasSave(
                    request_id='continue', expected_revision=current.revision, document=replay.document.model_dump()))
            after = await reopen(*args)
            assert after[:5] == before[:5] and after[-1] == deliveries
            assert after[5].revision == current.revision + 1 and after[5].document == replay.document
            assert not loopback[1]
        finally:
            await engine.dispose()
