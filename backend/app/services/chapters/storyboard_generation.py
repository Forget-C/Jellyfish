"""章节分镜从草稿提交任务，继续使用现有分镜 Worker 和检查流程。"""
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts.directing.common import Contract
from app.core.contracts.directing.storyboard_interaction import SceneContinuity, StoryboardAnswer
from app.models.generation_canvas import GenerationCanvas
from app.models.directing import StoryboardDraft
from app.models.llm import ModelCategoryKey, Provider
from app.models.studio import Chapter
from app.models.task import Task
from app.schemas.generation_canvas import CanvasFixedSource, CanvasRead, CreativeBasisCard
from app.services.chapters.storyboards import DraftRead, DraftScene, SceneRun, read_draft
from app.services.directing.storyboard_assembly import STORYBOARD_KIND
from app.services.generation_canvas.store import CanvasStore, SceneCanvasSeed
from app.services.llm.provider_resolver import resolve_provider_config_from_provider
from app.services.llm.resolver import get_model_by_category
from app.services.llm.task_execution import freeze_model_execution
from app.services.task_service import AWAITING_STORYBOARD_ANSWER, TaskService


class GenerationRequest(Contract):
    """核对页面所见的划分修订。"""

    revision: int
    scene_id: str | None = None
    continuity: SceneContinuity | None = None


async def lock_draft(db: AsyncSession, project_id: str, chapter_id: str, draft_id: UUID) -> StoryboardDraft:
    """针对一个流程串行核实重复提交及交付请求。"""
    scope = (StoryboardDraft.id == draft_id.hex, StoryboardDraft.chapter_id == chapter_id)
    if db.get_bind().dialect.name == 'sqlite':
        await db.execute(update(StoryboardDraft).where(*scope).values(updated_at=StoryboardDraft.updated_at))
    row = await db.scalar(select(StoryboardDraft).join(Chapter).where(
        *scope, Chapter.project_id == project_id).with_for_update().execution_options(populate_existing=True))
    if not row:
        raise HTTPException(404, '未找到该分镜草稿')
    return row


async def progress(db: AsyncSession, row: StoryboardDraft) -> DraftRead:
    """任务记录是运行状态与待办的唯一来源。"""
    draft = read_draft(row)
    if draft.delivered:
        return draft
    runs = []
    task_ids = row.task_ids or {}
    tasks = {task.id: task for task in (await db.scalars(select(Task).where(
        Task.id.in_(task_ids.values())))).all()} if task_ids else {}
    for scene in draft.scenes:
        if not scene.selected or scene.id not in task_ids:
            continue
        scene_id, task_id = scene.id, task_ids[scene.id]
        task = tasks[task_id]
        pending = task.stage == AWAITING_STORYBOARD_ANSWER
        candidate = task.result if task.status == 'succeeded' else None
        runs.append(SceneRun(
            scene_id=scene_id, task_id=task_id, status=task.status, error=task.error_message,
            continuity=task.input_snapshot['run_args'].get('continuity'),
            question=task.storyboard_interaction['pending'] if pending else None,
            issues=candidate['review']['issues'] if candidate else [],
            shots=[item['excerpt'] for item in candidate['review_draft']['shots']] if candidate else [],
        ))
    draft.runs = runs
    return draft


async def submit_scene(db: AsyncSession, draft: DraftRead, scene: DraftScene, canvas: CanvasRead,
                       continuity: SceneContinuity | None = None) -> Task:
    """只将该场次的摘录交给模型，由共同画布契约校验候选。"""
    model = await get_model_by_category(db, ModelCategoryKey.text)
    provider = await db.get(Provider, model.provider_id)
    config = resolve_provider_config_from_provider(provider=provider, category=ModelCategoryKey.text)
    args = {
        'scene_number': draft.scenes.index(scene) + 1 if len(draft.scenes) > 1 else None,
        'mode': 'complete', 'script_text': draft.raw_text[scene.span.start:scene.span.end],
        'source_version': draft.source_version, 'source_start': scene.span.start, 'source_explanations': [],
        'shooting_notes': [], 'objects': [], 'production_model_id': None, 'pending_modality': 'image',
        'production_capability': None, 'model_aware_production': True, 'production_model_name': None,
    }
    if continuity:
        args['continuity'] = continuity.model_dump(mode='json')
    return await TaskService(db).submit(
        kind=STORYBOARD_KIND, title=f'生成分镜 · {scene.title}', target_type='storyboard_draft',
        target_id=draft.id, project_id=canvas.project_id, provider_id=provider.id,
        snapshot={'canvas_id': canvas.id, 'chapter_id': canvas.document.fixed_source.chapter_id,
                  'scene_id': scene.id, 'storyboard_request': {'interactive': True},
                  'interactive_initial_revision': canvas.revision, 'run_args': args,
                  'model_id': model.id, 'model_name': model.name, 'provider_key': config.provider_key,
                  'model_execution_basis': freeze_model_execution(model, provider, config).model_dump(mode='json')})


async def generate(db: AsyncSession, project_id: str, chapter_id: str, draft_id: UUID,
                   body: GenerationRequest) -> DraftRead:
    """任务受理和预建目标共用一次事务，重复提交只返回已有进度。"""
    row = await lock_draft(db, project_id, chapter_id, draft_id)
    if row.revision != body.revision or row.stage != 'configure':
        raise HTTPException(409, '请核对当前场次划分')
    draft = read_draft(row)
    if body.continuity:
        scene = next((item for item in draft.scenes if item.id == body.scene_id and item.selected), None)
        link = body.continuity
        if not scene or scene.predecessor_id != link.scene_id:
            raise HTTPException(409, '承接场次已变化')
        tasks = dict(row.task_ids or {})
        if tasks.get(link.scene_id) != link.task_id or not link.task_id:
            raise HTTPException(409, '前场任务已变化')
        previous = await db.get(Task, link.task_id)
        if previous.status != 'succeeded':
            raise HTTPException(409, '请先完成前场分镜')
        if scene.id not in tasks:
            canvas = await db.get(GenerationCanvas, row.canvas_id)
            target = CanvasRead(id=canvas.id, project_id=project_id, revision=canvas.revision, document=canvas.document)
            task = await submit_scene(db, draft, scene, target, link)
            row.task_ids = {**tasks, scene.id: task.id}
            await db.flush()
        return await progress(db, row)
    if row.task_ids:
        return await progress(db, row)
    selected = [scene for scene in draft.scenes if scene.selected]
    if not selected:
        raise HTTPException(422, '请至少选择一个场次')
    selected_ids = {scene.id for scene in selected}
    for scene in selected:
        if scene.predecessor_id and scene.predecessor_id not in selected_ids and not scene.continuity_text:
            raise HTTPException(422, f'请补充「{scene.title}」的承接说明或补选前场')
    basis = CreativeBasisCard(id=uuid4().hex, text=row.raw_text, selection_start=0,
                              selection_end=len(row.raw_text), source_locator=f'{row.name} · {draft.source_version[:8]}')
    fixed = CanvasFixedSource(card_id=basis.id, chapter_id=chapter_id,
                              chapter_version=draft.source_version, whole_chapter=True)
    canvas = await CanvasStore(db, project_id).create(row.name, scene=SceneCanvasSeed(None, basis, fixed))
    canvas.kind = 'creating'
    row.canvas_id = canvas.id
    target = CanvasRead(id=canvas.id, project_id=project_id, revision=canvas.revision, document=canvas.document)
    tasks = {}
    for scene in selected:
        if scene.predecessor_id in selected_ids:
            continue
        link = SceneContinuity(scene_id=scene.predecessor_id, text=scene.continuity_text) if scene.predecessor_id else None
        task = await submit_scene(db, draft, scene, target, link)
        tasks[scene.id] = task.id
    row.task_ids = tasks
    await db.flush()
    return await progress(db, row)


async def answer(db: AsyncSession, project_id: str, chapter_id: str, draft_id: UUID,
                 task_id: str, body: StoryboardAnswer) -> DraftRead:
    """只有当前草稿正在采用的任务可以继续处理答复。"""
    row = await lock_draft(db, project_id, chapter_id, draft_id)
    if row.stage != 'configure' or task_id not in (row.task_ids or {}).values():
        raise HTTPException(409, '问题已变化，请刷新后继续')
    await TaskService(db).answer_storyboard_question(task_id, body, current_scene=True)
    return await progress(db, row)
