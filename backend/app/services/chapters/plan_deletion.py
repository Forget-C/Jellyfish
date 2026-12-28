"""仅处理尚未交付的拍摄方案。任务归属同时核对项目、章节和方案。"""
from time import time

from fastapi import HTTPException
from sqlalchemy import select

from app.models.studio_projects import ShootingPlan
from app.models.task import Task
from app.schemas.studio.chapter_sources import PlanLoss, PlanTaskLoss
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


async def discard(db, chapter, plan_id, token=None):
    """不删除文件或画布。确认时切断旧任务与可复用编号的联系。"""
    plans = await losses(db, chapter, plan_id, lock=token is not None)
    plan, = plans
    current = digest([chapter.id, chapter.draft_instance_id, plan.model_dump(mode='json')])
    if token is not None:
        require_idle(plans)
        if token != current:
            raise HTTPException(409, '方案或引用已变化，请重新预览')
        if plan.tasks:
            await TaskService(db).retire_targets(Task.id.in_([task.id for task in plan.tasks]))
        await db.delete(await db.get(ShootingPlan, (chapter.id, plan_id)))
        await db.flush()
    return plan, current
