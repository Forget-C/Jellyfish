"""仅在方案事务内解除一次直接前场等待，复用任务领取与失效控制。"""
from fastapi import HTTPException
from sqlalchemy import select

from app.models.task import Task
from app.services.chapters.direction_agent import DirectionScope
from app.services.chapters.shooting_plans import detail
from app.services.task_events import append_task_status
from app.services.task_service import WAITING_PLAN_STORYBOARD, TaskService, utcnow


def predecessor(plan, source, target):
    """只允许读明确指定前场的正式分镜；跨场共用镜未拆开时不扩大外发范围。"""
    scenes = [row for row in plan.structured_script['scenes'] if row['id'] in plan.shooting_order]
    order = [row['id'] for row in scenes]
    if source not in order or target not in order or order.index(source) >= order.index(target):
        raise HTTPException(422, '请选择拍摄范围内的直接前场')
    keys = {item['id'] for item in scenes[order.index(source)]['items']}
    shots = [row for row in plan.shots if keys.intersection(row['item_ids'])]
    if not shots or any(not keys.issuperset(row['item_ids']) for row in shots):
        return None
    if any(issue.target in keys | {source} for issue in detail(plan).shot_issues):
        return None
    return dict(scene=source, shots=shots)


def waiting(plan, project_id):
    return select(Task).where(
        Task.project_id == project_id, Task.kind == 'shooting_direction', Task.target_id == plan.id,
        Task.input_snapshot['task_public_metadata']['chapter_id'].as_string() == plan.chapter_id,
        Task.status == 'queued', Task.stage == WAITING_PLAN_STORYBOARD, Task.target_removed.is_(False),
    ).with_for_update().execution_options(populate_existing=True)


async def authorize_wait(db, project_id, plan, source, target):
    if predecessor(plan, source, target):
        raise HTTPException(409, '前场已有正式分镜，请核对后直接继续')
    for task in await db.scalars(waiting(plan, project_id)):
        meta = task.input_snapshot['task_public_metadata']
        if meta['target'] == source or meta['wait_for_scene'] == target:
            raise HTTPException(409, '不能串接自动等待，请手动补齐后继续')


async def refresh_waits(db, project_id, plan):
    """等待期间不得扩展授权或刷新期限。原任务仅在前场齐备时取得对应镜头。"""
    from app.services.chapters.plan_direction import matching_inputs
    for task in await db.scalars(waiting(plan, project_id)):
        snapshot = task.input_snapshot
        meta = snapshot['task_public_metadata']
        scope = DirectionScope.model_validate(snapshot['agent_input'])
        try:
            previous = predecessor(plan, meta['wait_for_scene'], scope.target)
            valid = (plan.basis_version == meta['basis_version'] and task.deadline_at > utcnow()
                     and await matching_inputs(db, project_id, plan, scope, {}))
        except HTTPException:
            valid = False
        if not valid:
            await TaskService(db).finish(task.id, error_code='plan_wait_invalid',
                                         error='等待授权已失效，请核对当前方案后重新授权')
        elif previous:
            scope.storyboard['predecessor'] = previous
            task.input_snapshot = dict(snapshot, agent_input=scope.model_dump(mode='json'),
                                       task_public_metadata=dict(meta, revision=plan.revision))
            task.stage = 'queued'
            append_task_status(db, task)


def require_boards(plan, scope, wait_for_scene=None):
    """合并手写与剧本承接。多来源只准手动继续，缺项不占用任务。"""
    states = scope.storyboard['design'].get('continuity', [])
    required = [row for row in states if row.get('waiting') == '待前场分镜']
    sources = list(dict.fromkeys(row['scene'] for row in required))
    if not sources or sources == [wait_for_scene]:
        return
    boards = {source: predecessor(plan, source, scope.target) for source in sources}
    missing = [row['subject'] for row in required if not boards[row['scene']]]
    if missing:
        raise HTTPException(409, '请补齐前场正式分镜：' + '、'.join(missing))
    if wait_for_scene:
        raise HTTPException(409, '必要前场已齐备，请手动继续')
    for row in required:
        del row['waiting']
    scope.storyboard['predecessors'] = list(boards.values())
