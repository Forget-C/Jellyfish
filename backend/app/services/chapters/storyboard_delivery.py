"""一次性整合已核对的分镜，保存回执和草稿结束在同一事务内生效。"""
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts.directing.common import Contract
from app.models.generation_canvas import GenerationCanvas
from app.models.task import Task
from app.schemas.generation_canvas import (
    CanvasDocument, CanvasSave, CanvasSaved, CanvasSourceIndex, CanvasStoryboardOrigin,
    CanvasStoryboardScene, TextContentCard,
)
from app.services.chapters.canvases import DELIVERY_RECEIPT
from app.services.chapters.storyboard_generation import lock_draft
from app.services.chapters.storyboards import DraftRead, DraftScene, read_draft
from app.services.generation_canvas.store import CanvasStore


class DeliveryRequest(Contract):
    """不接受调用方提供的画布文档或候选正文。"""

    revision: int
    task_ids: list[str]
    accept_issues: bool = False


def scene_document(draft: DraftRead, scene: DraftScene, task: Task, accept_issues: bool) -> CanvasDocument:
    """以本次采用的整章版本定位场次，镜头与场次都引用同一张原文卡。"""
    snapshot, result = task.input_snapshot, task.result or {}
    start, end = scene.span.start, scene.span.end
    excerpt = draft.raw_text[start:end]
    if (task.target_type != 'storyboard_draft' or task.target_id != draft.id
            or snapshot['scene_id'] != scene.id or snapshot['canvas_id'] != draft.canvas_id
            or task.project_id != result.get('document', {}).get('project_id')):
        raise HTTPException(409, '分镜任务不属于当前草稿')
    args = snapshot['run_args']
    if (args['source_version'], args['script_text'], args['source_start']) != (draft.source_version, excerpt, start):
        raise HTTPException(409, '场次原文依据已变化')
    if (task.status != 'succeeded' or result.get('review_state') not in ('passed', 'warning', 'conflict')
            or result.get('production_conflicts') or result.get('unresolved_replan')):
        raise HTTPException(409, '场次依据已变化或生成尚未完成')
    if result['review_state'] != 'passed' and not accept_issues:
        raise HTTPException(409, '请先核对分镜审查问题')
    document = CanvasDocument.model_validate(result['document'])
    index = document.storyboard
    if (document.id != draft.canvas_id or not index or index.task_id != task.id
            or index.source_version != draft.source_version):
        raise HTTPException(409, '分镜候选不属于当前画布')
    card = TextContentCard(id=uuid4().hex, text=excerpt)
    document.cards.insert(1, card)
    document.display_titles[f'card:{card.id}'] = f'场次 · {scene.title}'
    source = CanvasSourceIndex(card_id=document.fixed_source.card_id, start=start, end=end,
                               excerpt=excerpt, source_version=draft.source_version)
    index.origins[card.id] = CanvasStoryboardOrigin(semantic_key=f'scene:{scene.id}', sources=[source])
    for note in args.get('shooting_notes', []):
        explanation = TextContentCard(id=uuid4().hex, text=note['text'])
        document.cards.insert(2, explanation)
        document.display_titles[f'card:{explanation.id}'] = f'拍摄解释 · {scene.title}'
        index.origins[explanation.id] = CanvasStoryboardOrigin(semantic_key=f'note:{scene.id}', sources=[source])
    index.scenes.append(CanvasStoryboardScene(scene_id=scene.id, title=scene.title, card_id=card.id,
                        start=start, end=end, task_id=task.id, shot_ids=[shot.shot_id for shot in index.shots]))
    return document


async def deliver(db: AsyncSession, project_id: str, chapter_id: str, draft_id: UUID,
                  body: DeliveryRequest) -> CanvasSaved:
    """核实请求时只读首次保存回执，不读取已被继续编辑的画布修订。"""
    row = await lock_draft(db, project_id, chapter_id, draft_id)
    if not row.canvas_id or row.revision != body.revision or list((row.task_ids or {}).values()) != body.task_ids:
        raise HTTPException(409, '请核对最新场次任务')
    store = CanvasStore(db, project_id)
    if row.stage == 'delivered':
        receipt = await store.save_receipt(row.canvas_id, DELIVERY_RECEIPT)
        if not receipt:
            raise HTTPException(404, '画布不存在')
        return CanvasSaved.model_validate(receipt)
    if row.stage != 'configure' or len(row.scenes) != 1:
        raise HTTPException(409, '请先确认当前场次范围')
    draft = read_draft(row)
    scene = draft.scenes[0]
    task = await db.get(Task, row.task_ids[scene.id])
    document = scene_document(draft, scene, task, body.accept_issues)
    canvas = await db.get(GenerationCanvas, row.canvas_id, with_for_update=True)
    if not canvas or canvas.project_id != project_id or canvas.kind != 'creating':
        raise HTTPException(409, '目标画布已变化')
    canvas.kind = 'scene'
    await db.flush()
    receipt = await store.save(canvas.id, CanvasSave(request_id=DELIVERY_RECEIPT,
                               expected_revision=task.result['base_revision'], document=document.model_dump()))
    row.contexts = None
    row.stage, row.raw_text, row.scenes = 'delivered', '', []
    await db.flush()
    return CanvasSaved.model_validate(receipt)
