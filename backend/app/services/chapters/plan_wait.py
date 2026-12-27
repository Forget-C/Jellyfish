"""仅在方案事务内解除一次直接前场等待，复用任务领取与失效控制。"""
from fastapi import HTTPException
from sqlalchemy import select

from app.models.task import Task
from app.services.chapters.direction_agent import DirectionScope
from app.services.chapters.shooting_plans import detail
from app.services.task_events import append_task_status
from app.services.task_service import WAITING_PLAN_STORYBOARD, TaskService, utcnow


def predecessor(plan, source, target, storyboard, *, recheck=False):
    """只允许读明确指定前场的正式分镜；跨场共用镜未拆开时不扩大外发范围。"""
    scenes = [row for row in plan.structured_script['scenes'] if row['id'] in plan.shooting_order]
    order = [row['id'] for row in scenes]
    numbers = {row['id']: i for i, row in enumerate(plan.structured_script['scenes'], 1)}
    if source not in order or target not in order:
        raise HTTPException(422, '请选择拍摄范围内的直接前场')
    if order.index(source) >= order.index(target):
        raise HTTPException(422, f'第 {numbers[target]} 场不能等待第 {numbers[source]} 场，'
                                 '仅允许等待更早的场次，避免循环等待')
    keys = {item['id'] for item in scenes[order.index(source)]['items']}
    # 有明确承接条目时，外发与复核共用实际引用的镜头。仅指定场次时沿用全场。
    referenced = {row['source'] for row in storyboard['design'].get('continuity', [])
                  if row['scene'] == source and (row.get('need') == 'board' or row.get('waiting') == '待前场分镜')}
    selected = referenced or keys
    # 首次读取沿用前场整场就绪约定。已授权的后续复核只看用到的部分。
    checked = selected if recheck else keys
    shots = [row for row in plan.shots if checked.intersection(row['item_ids'])]
    if not shots or any(not keys.issuperset(row['item_ids']) for row in shots):
        return None
    if any(issue.target in checked | {source} for issue in detail(plan).shot_issues):
        return None
    return dict(scene=source, shots=[row for row in shots if selected.intersection(row['item_ids'])])


def waiting(plan, project_id):
    return select(Task).where(
        Task.project_id == project_id, Task.kind == 'shooting_direction', Task.target_id == plan.id,
        Task.input_snapshot['task_public_metadata']['chapter_id'].as_string() == plan.chapter_id,
        Task.status == 'queued', Task.stage == WAITING_PLAN_STORYBOARD, Task.target_removed.is_(False),
    ).with_for_update().execution_options(populate_existing=True)


async def authorize_wait(db, project_id, plan, source, scope):
    target = scope.target
    if predecessor(plan, source, target, scope.storyboard):
        raise HTTPException(409, '前场已有正式分镜，请核对后直接继续')
    for task in await db.scalars(waiting(plan, project_id)):
        meta = task.input_snapshot['task_public_metadata']
        if meta['target'] == source or meta['wait_for_scene'] == target:
            order = [row['id'] for row in plan.structured_script['scenes']]
            raise HTTPException(409, f"第 {order.index(meta['target'])+1} 场正在等待第 "
                                     f"{order.index(meta['wait_for_scene'])+1} 场，不能串接自动等待，请手动补齐后继续")


async def refresh_waits(db, project_id, plan):
    """等待期间不得扩展授权或刷新期限。原任务仅在前场齐备时取得对应镜头。"""
    from app.services.chapters.plan_direction import matching_inputs, review_neighbors
    for task in await db.scalars(waiting(plan, project_id)):
        snapshot = task.input_snapshot
        meta = snapshot['task_public_metadata']
        scope = DirectionScope.model_validate(snapshot['agent_input'])
        try:
            previous = predecessor(plan, meta['wait_for_scene'], scope.target, scope.storyboard)
            valid = (plan.basis_version == meta['basis_version'] and task.deadline_at > utcnow()
                     and await matching_inputs(db, project_id, plan, scope, {}))
        except HTTPException:
            valid = False
        if not valid:
            await TaskService(db).finish(task.id, error_code='plan_wait_invalid',
                                         error='等待授权已失效，请核对当前方案后重新授权')
        elif previous:
            scope.storyboard['predecessor'] = previous
            review_neighbors(plan, scope)
            task.input_snapshot = dict(snapshot, agent_input=scope.model_dump(mode='json'),
                                       task_public_metadata=dict(meta, revision=plan.revision))
            task.stage = 'queued'
            append_task_status(db, task)


def require_boards(plan, scope, wait_for_scene=None, *, recheck=False):
    """合并手写与剧本承接。多来源只准手动继续，缺项不占用任务。"""
    states = scope.storyboard['design'].get('continuity', [])
    required = [row for row in states if row.get('waiting') == '待前场分镜']
    sources = list(dict.fromkeys(row['scene'] for row in required))
    if not sources or sources == [wait_for_scene]:
        return
    boards = {source: predecessor(plan, source, scope.target, scope.storyboard, recheck=recheck) for source in sources}
    missing = [row['subject'] for row in required if not boards[row['scene']]]
    if missing:
        raise HTTPException(409, '请补齐前场正式分镜：' + '、'.join(missing))
    if wait_for_scene:
        raise HTTPException(409, '必要前场已齐备，请手动继续')
    for row in required:
        del row['waiting']
    scope.storyboard['predecessors'] = list(boards.values())
