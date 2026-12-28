"""单独放弃或成对删除拍摄方案。任务归属同时核对项目、章节和方案。"""
from time import time

from fastapi import HTTPException
from sqlalchemy import select

from app.models.generation_canvas import CanvasResultSet, CanvasRun, CanvasSaveReceipt
from app.models.studio import Chapter, FileUsage
from app.services.chapters.canvases import DELIVERY_RECEIPT, delivered_store, delivered_chapter_canvases
from app.services.generation_canvas.errors import CanvasDomainError
from app.services.studio.project_access import require_project
from app.models.studio_projects import ShootingPlan
from app.models.task import Task
from app.schemas.studio.chapter_sources import PairedCanvasLoss, PlanDiscardPreview, PlanLoss, PlanTaskLoss
from app.services.chapters.confirmation_review import digest
from app.services.studio.plan_references import player_images, production_images, visible_plan_references
from app.services.task_service import TaskService


async def losses(db, chapter, plan_id=None, *, lock=False):
    """单独放弃与整章删除共用事实。提交前在独占章锁下重新读，编辑续租不改变内容。"""
    query = select(ShootingPlan).where(ShootingPlan.chapter_id == chapter.id).order_by(ShootingPlan.id)
    if plan_id:
        query = query.where(ShootingPlan.id == plan_id)
    plans = (await db.scalars(query.with_for_update() if lock else query)).all()
    if not plans:
        if plan_id:
            raise HTTPException(404, '找不到该拍摄方案')
        return []

    def production_ids(plan):
        design = plan.design_data or {}
        return [file_id for _, file_id, _, _ in production_images(
            {shot["id"] for shot in plan.shots},
            design.get("_still_positions"), design.get("_video_positions"), design.get("_alternatives"),
            design.get("_position_prompts"))]

    uses = {plan.id: [row['reference_file_id'] for row in plan.object_designs or [] if row.get('reference_file_id')]
            + [row["file_id"] for row in (plan.design_data or {}).get("_actor_photos", [])]
            + [row["file_id"] for row in (plan.design_data or {}).get("_look_photos", [])]
            + [ref['file_id'] for _, _, _, ref in player_images(plan.shots)] + production_ids(plan) for plan in plans}
    ids = {file_id for rows in uses.values() for file_id in rows}
    references, hidden = await visible_plan_references(db, ids, {chapter.project_id}) if ids else ([], set())
    jobs = select(Task.id, Task.target_id, Task.title, Task.status).where(
        Task.project_id == chapter.project_id, Task.target_type == 'shooting_direction',
        Task.target_id.in_([plan.id for plan in plans]), Task.target_removed.is_(False),
        Task.input_snapshot['task_public_metadata']['chapter_id'].as_string() == chapter.id,
    ).order_by(Task.id)
    tasks = (await db.execute(jobs.with_for_update() if lock else jobs)).all()
    result = []
    for plan in plans:
        files = set(uses[plan.id])
        locations = sorted((row for row in references if row.file_id in files),
                           key=lambda row: (row.file_id, row.chapter_id, row.plan_id, row.scene_id, row.object_id))
        own = [row for row in locations if row.chapter_id == chapter.id and row.plan_id == plan.id]
        if len(own) != len(uses[plan.id]):
            raise HTTPException(409, '无法核实方案引用，请重新核对')
        result.append(PlanLoss(
            id=plan.id, chapter_id=chapter.id, name=plan.name, revision=plan.revision, scenes=len(plan.shooting_order),
            designs=[key for key, value in (plan.direction or {}).items() if value],
            objects=len(plan.object_designs or []), looks=len(plan.shared_looks or []),
            editor=plan.editor['name'] if plan.editor and plan.editor['until'] > time() else None,
            tasks=[PlanTaskLoss(id=row.id, title=row.title, status=row.status)
                   for row in tasks if row.target_id == plan.id],
            references=locations, hidden_references=bool(files & hidden),
        ))
    return result


def require_idle(plans):
    """不自动取消任务，也不抢占其他窗口的未完编辑。"""
    if any(plan.editor is not None or any(job.status in ('queued', 'running') for job in plan.tasks)
           for plan in plans):
        raise HTTPException(409, '请先结束方案编辑和在途任务，再重新预览')


async def _canvas_loss(db, chapter, row, lock, canvas_id):
    """交付回执、实际项目和固定来源必须双向一致。活动任务仍可预览，不能确认。"""
    await require_project(db, chapter.project_id, 'read')
    await require_project(db, chapter.project_id, 'delete')
    store = await delivered_store(db, chapter.project_id, chapter.id, canvas_id)
    canvas = await store.get(canvas_id, lock=lock)
    doc = canvas.document
    source = doc.get('fixed_source') or {}
    receipt = await db.get(CanvasSaveReceipt, (canvas_id, DELIVERY_RECEIPT))
    if (source.get('shooting_plan_id') != (row.id if row else None) or source.get('chapter_id') != chapter.id
            or not receipt or (row and receipt.response != row.first_delivery)):
        raise HTTPException(409, '无法核实方案与画布的对应关系')
    blocked = None
    try:
        await store.require_idle(canvas)
    except CanvasDomainError as error:
        if lock:
            raise
        blocked = error.detail['message']

    titles = doc.get('display_titles', {})
    cards, extras = [], []
    for card in doc['cards']:
        label = titles.get('card:' + card['id']) or card.get('name') or card['type']
        if card['type'] == 'direction.shot':
            if card['id'] not in source.get('shot_basis', {}):
                extras.append(label)
            if text := card.get('visible_result', {}).get('text'):
                label += ' · ' + text
        cards.append(label)
    uses = (await db.execute(select(FileUsage.id, FileUsage.file_id).where(
        FileUsage.project_id == chapter.project_id,
        FileUsage.source_ref.startswith(canvas_id + ':', autoescape=True)).order_by(FileUsage.id))).all()
    runs = sorted(await db.scalars(select(CanvasRun.id).where(CanvasRun.canvas_id == canvas_id)))
    results = sorted(await db.scalars(select(CanvasResultSet.id).where(CanvasResultSet.canvas_id == canvas_id)))
    loss = PairedCanvasLoss(id=canvas_id, name=doc['name'], revision=canvas.revision, cards=cards,
                            extra_shots=extras, files=sorted({item.file_id for item in uses}),
                            runs=len(runs), results=len(results), blocked=blocked)
    return store, canvas, loss, [runs, results, [item.id for item in uses]]


async def chapter_canvases(db, chapter, preview, lock):
    """整章预览与实际删除采用同一范围。拒绝孤立配对，其他位置只披露共享文件。"""
    rows = await db.scalars(select(ShootingPlan).where(ShootingPlan.chapter_id == chapter.id))
    paired = {row.first_delivery['canvas_id']: row for row in rows if row.first_delivery}
    statement = delivered_chapter_canvases().where(Chapter.id == chapter.id)
    history = []
    for key in sorted(row.id for row in await db.execute(statement)):
        plan = paired.pop(key, None)
        _, _, loss, records = await _canvas_loss(db, chapter, plan, lock, key)
        if plan:
            preview.canvas_plans[key] = plan.id
        preview.canvases.append(loss)
        history.append(records)
    if paired:
        raise HTTPException(409, '无法核实方案与画布的对应关系')
    files = {file for canvas in preview.canvases for file in canvas.files}
    files.update(ref.file_id for plan in preview.plans for ref in plan.references)
    if files:
        own = {key for _, _, uses in history for key in uses}
        query = select(FileUsage.id, FileUsage.file_id).where(
            FileUsage.project_id == chapter.project_id, FileUsage.file_id.in_(files),
            FileUsage.id.not_in(own)).order_by(FileUsage.id)
        others = (await db.execute(query)).all()
        preview.shared_files = sorted({row.file_id for row in others})
        history.append([row.id for row in others])
    return history


async def discard(db, chapter, plan_id, token=None, canvas_id=None):
    """在同一事务中重新核对双方，释放已结束的引用并保留项目原件。"""
    lock = token is not None
    plans = await losses(db, chapter, plan_id, lock=lock)
    plan, = plans
    row = await db.get(ShootingPlan, (chapter.id, plan_id), with_for_update=lock)
    store, canvas, loss, history = None, None, None, []
    if row.first_delivery:
        store, canvas, loss, history = await _canvas_loss(db, chapter, row, lock, row.first_delivery['canvas_id'])
    current = digest([chapter.id, chapter.draft_instance_id, plan.model_dump(mode='json'),
                      loss.model_dump(mode='json') if loss else None, history])
    if lock:
        require_idle(plans)
        # 旧客户端只认识单侧放弃，不能仅凭预览令牌扩大删除范围。
        if canvas_id != (loss.id if loss else None) or token != current:
            raise HTTPException(409, '方案或引用已变化，请重新预览')
        if store and canvas and loss:
            await store.delete_record(canvas, expected_revision=loss.revision)
        if plan.tasks:
            await TaskService(db).retire_targets(Task.id.in_([task.id for task in plan.tasks]))
        await db.delete(row)
        await db.flush()
    return PlanDiscardPreview(plan=plan, token=current, canvas=loss)
