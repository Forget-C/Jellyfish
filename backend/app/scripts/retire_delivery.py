"""独占开发副本。按原决定核对单组建卡回执，按原草稿和画布解除空占位。"""
import argparse
import asyncio
import json

from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.models import Chapter, Project, Task
from app.models.approval import ApprovalDecision, ApprovalRequest, ApprovalSubject
from app.models.canvas_assistant import CanvasAssistantTurn
from app.models.canvas_edit_approval import CanvasEditApprovalExecution, CanvasEditApprovalSnapshot
from app.models.directing import StoryboardDraft
from app.models.generation_canvas import CanvasEventHead, CanvasSaveReceipt, GenerationCanvas
from app.schemas.generation_canvas import CanvasDiagnostic, CanvasDocument, CanvasFixedSource, CreativeBasisCard
from app.scripts.interrupt_execution_queue import require_exclusive
from app.scripts.storyboard_retirement import copy_url, protected_links
from app.services.chapters.storyboards import read_draft
from app.services.generation_canvas.approved_edits import CanvasEditExecutionReceipt
from app.services.generation_canvas.edits import CanvasEditPreview, CanvasEditReceipt, _receipt_key
from app.services.generation_canvas.store import CanvasStore


def verify_seed(row, canvas):
    """只接受与预建时完全相同的章节原文卡，额外内容一律保留。"""
    draft = read_draft(row)
    source = CanvasDocument.model_validate(canvas.document).fixed_source
    if not source:
        raise ValueError('占位缺少原文')
    card = CreativeBasisCard(id=source.card_id, text=draft.raw_text, selection_start=0,
        selection_end=len(draft.raw_text), source_locator=f'{draft.name} · {draft.source_version[:8]}')
    expected = CanvasDocument(id=canvas.id, project_id=canvas.project_id, name=draft.name, cards=[card],
        display_titles={f'card:{card.id}': '章节原文'}, fixed_source=CanvasFixedSource(
            card_id=card.id, chapter_id=row.chapter_id, chapter_version=draft.source_version, whole_chapter=True))
    if canvas.document != expected.model_dump(mode='json') or canvas.card_types != {card.id: card.type}:
        raise ValueError('占位已有编辑')


async def release(db, draft_id, canvas_id):
    drafts = {row.id: row for row in await db.scalars(select(StoryboardDraft))}
    canvases = {row.id: row for row in await db.scalars(select(GenerationCanvas))}
    row, canvas = drafts[draft_id], canvases[canvas_id]
    if (row.canvas_id != canvas_id or row.stage != 'configure' or row.delivery_request is not None
            or row.task_ids or row.waiting_authorizations):
        raise ValueError('草稿交付待核')
    if row.organization_state or row.authorization_receipts or row.candidate_edits or row.temporary_edits:
        raise ValueError('草稿交付待核')
    owner = await db.scalar(select(Project).join(Chapter, Project.id == Chapter.project_id)
                            .where(Chapter.id == row.chapter_id))
    if (not owner or owner.id != canvas.project_id or owner.tenant_id != canvas.tenant_id
            or canvas.kind != 'creating' or canvas.revision):
        raise ValueError('画布非原始占位')
    if canvas.sequence_id or canvas.detached_proofs or canvas.frame_selections or canvas.check_edge_revisions:
        raise ValueError('画布非原始占位')
    verify_seed(row, canvas)
    tasks = list(await db.scalars(select(Task)))
    if await protected_links(db, tasks, drafts, canvases, {draft_id}, {canvas_id}):
        raise ValueError('占位仍有引用')
    # 所有按画布关联的历史都需保护，不能依赖级联删除。仅空事件头随占位退出。
    head = await db.get(CanvasEventHead, canvas_id)
    if not head or head.cursor or await db.scalar(select(ApprovalSubject.id).where(ApprovalSubject.scope_id == canvas_id)):
        raise ValueError('占位已有事件或审批')
    for table in GenerationCanvas.metadata.tables.values():
        if 'canvas_id' in table.c and table not in (CanvasEventHead.__table__, StoryboardDraft.__table__):
            if await db.scalar(select(table.c.canvas_id).where(table.c.canvas_id == canvas_id).limit(1)):
                raise ValueError('占位已有业务记录')
    row.canvas_id = None
    row.revision += 1
    await db.delete(canvas)


async def reconcile(db, decision_id):
    """仅核回建卡决定。已在执行的布局不推测交付，随 unknown 返回并继续停写核对。

    外层事务正常退出时会提交已核回执并停止其扫描。仍能触发写入的等待布局或
    其他提案必须先处理，抛错使整批回滚，避免部分解除。
    """
    decision = await db.get(ApprovalDecision, decision_id)
    if not decision or decision.id != decision_id or decision.action != 'approve':
        raise ValueError('请核对批准决定')
    request = await db.get(ApprovalRequest, decision.request_id)
    subject = await db.get(ApprovalSubject, request.subject_id)
    snapshot = await db.get(CanvasEditApprovalSnapshot, request.id)
    canvas = await db.get(GenerationCanvas, subject.scope_id)
    if (subject.object_type != 'canvas-edit' or subject.scope_kind != 'canvas' or not snapshot or not canvas
            or subject.active_request_id != request.id):
        raise ValueError('审批对象变化')
    if (subject.tenant_id != canvas.tenant_id or subject.scope_id != canvas.id
            or canvas.id != snapshot.canvas_id or canvas.project_id or snapshot.project_id):
        raise ValueError('画布归属不一致')
    if (not request.initiator_user_id or request.initiator_user_id != canvas.owner_user_id
            or request.snapshot_ref != 'canvas-edit:' + CanvasStore.command_digest(snapshot.plan)):
        raise ValueError('原申请归属或快照不一致')
    plan = CanvasEditPreview.model_validate(snapshot.plan)
    group, = plan.groups
    change, = group.differences
    if (plan.canvas_id != canvas.id or decision.group_ids != [group.id] or request.group_ids != [group.id]
            or request.group_states != {group.id: 'approved'}):
        raise ValueError('批准与分组不一致')
    if (len(change.path) != 2 or change.path[0] != 'cards' or change.before.exists
            or not change.after.exists or change.after.value.get('id') != change.path[1]):
        raise ValueError('请核对单组建卡范围')
    key = 'approved:' + CanvasStore.command_digest({'decision': decision.id, 'group': group.id})
    saved = await db.get(CanvasSaveReceipt, (canvas.id, _receipt_key(key)))
    identity = dict(request_id=request.id, decision_id=decision.id, group_id=group.id)
    result = recover(canvas, plan, key, saved, identity)
    db.add(CanvasEditApprovalExecution(**identity, group_key=CanvasStore.command_digest({'group': group.id}),
                                       receipt=result.model_dump(mode='json')))
    snapshot.next_scan_at = None
    unknown = []
    for turn in await db.scalars(select(CanvasAssistantTurn).where(CanvasAssistantTurn.canvas_id == canvas.id)):
        state = (turn.layout or {}).get('state')
        if state == 'executing':
            unknown.append(turn.request_id)
        elif state in ('waiting', 'proposed') or turn.proposal:
            raise ValueError('请先核实其他待写布局或提案')
    return dict(state=result.state, unknown=unknown)


def recover(canvas, plan, key, saved, identity):
    """保存事务的原回执优先。无回执时仅原始空画布可证明从未写入。"""
    document = CanvasDocument.model_validate(canvas.document)
    if document.id != canvas.id or document.project_id:
        raise ValueError('画布身份变化')
    if not saved:
        if canvas.revision or plan.revision or document.cards or canvas.card_types:
            raise ValueError('交付待核，保持停写')
        return CanvasEditExecutionReceipt(**identity, state='failed', diagnostic=CanvasDiagnostic(
            code='APPROVAL_EXPIRED', message='旧批准已失效，未写入', target={'canvas_id': canvas.id}, blocks=['save']))
    group, = plan.groups
    digest = CanvasStore.command_digest({'plan': plan.model_dump(mode='json'), 'groups': (group.id,)})
    edit = CanvasEditReceipt.model_validate(saved.response['edit'])
    result, = edit.groups
    if (saved.request_hash != digest or saved.initiator_user_id != canvas.owner_user_id
            or edit.canvas_id != canvas.id or edit.request_id != key or result.group_id != group.id):
        raise ValueError('原回执不匹配，保持停写')
    if (result.state != 'applied' or not plan.revision < edit.revision <= canvas.revision
            or group.differences[0].path[1] not in {card.id for card in document.cards}):
        raise ValueError('交付待核，保持停写')
    return CanvasEditExecutionReceipt(**identity, state='applied', canvas_revision=edit.revision, result=result)


async def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--placeholder', nargs=2, metavar=('DRAFT', 'CANVAS'))
    parser.add_argument('decisions', nargs='*')
    args = parser.parse_args()
    if not args.decisions and not args.placeholder:
        parser.error('请指定原批准决定或待解除占位')
    engine = create_async_engine(copy_url(), isolation_level='SERIALIZABLE')
    try:
        async with async_sessionmaker(engine).begin() as db:
            await require_exclusive(db)
            report = {key: await reconcile(db, key) for key in args.decisions}
            if args.placeholder:
                await release(db, *args.placeholder)
        print(json.dumps(report))
    finally:
        await engine.dispose()


if __name__ == '__main__':
    asyncio.run(main())
