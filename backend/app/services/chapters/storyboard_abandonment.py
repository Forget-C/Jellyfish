"""放弃未交付的章节画布，保留任务追溯和最小防重放记录。"""
from fastapi import HTTPException
from sqlalchemy import and_, or_, select

from app.core.contracts.directing.common import Contract
from app.models.directing import StoryboardAbandonment
from app.models.generation_canvas import GenerationCanvas
from app.models.task import Task
from app.services.chapters.storyboard_generation import lock_draft
from app.services.chapters.storyboards import review_status
from app.services.generation_canvas.store import CanvasStore
from app.services.task_service import TaskService


class Abandonment(Contract):
    """放弃前明确核对的影响范围。"""

    revision: int
    completed: int
    active: int
    has_results: bool


async def abandonment(db, project_id, chapter_id, draft_id, confirmation: Abandonment | None = None) -> Abandonment:
    """和首次交付按相同顺序锁定草稿，核对期间已变化的影响需要重新确认。"""
    row = await lock_draft(db, project_id, chapter_id, draft_id)
    if row.stage == 'delivered':
        raise HTTPException(409, '画布已经交付')
    ids = await db.scalars(select(Task.id).where(Task.project_id == project_id, or_(
        and_(Task.target_type.in_(('storyboard_draft', 'storyboard_notes')), Task.target_id == row.id),
        and_(Task.target_type.in_(('storyboard_division', 'storyboard_objects')),
             Task.input_snapshot['task_public_metadata']['draft_id'].as_string() == row.id))))
    query = select(Task).where(Task.id.in_(ids.all())).order_by(Task.id)
    tasks = (await db.scalars(query.with_for_update() if confirmation else query)).all()
    active = [task.id for task in tasks if task.status in ('queued', 'running')]
    current = (row.task_ids or {}).values()
    impact = Abandonment(revision=row.revision, active=len(active),
                         completed=sum(task.id in current and review_status(task) == 'passed' for task in tasks),
                         has_results=any(task.status == 'succeeded' for task in tasks))
    if not confirmation:
        return impact
    if impact != confirmation:
        raise HTTPException(409, '创建进度已变化，请重新确认放弃范围')
    service = TaskService(db)
    for task_id in active:
        await service.request_cancel(task_id, reason='放弃创建')
    if row.canvas_id:
        canvas = await db.get(GenerationCanvas, row.canvas_id, with_for_update=True)
        if not canvas or canvas.project_id != project_id or canvas.kind != 'creating':
            raise HTTPException(409, '画布已变化，请刷新')
        await CanvasStore(db, project_id).delete_record(canvas, expected_revision=canvas.revision)
    db.add(StoryboardAbandonment(id=row.id, chapter_id=chapter_id))
    await db.delete(row)
    await db.flush()
    return impact
