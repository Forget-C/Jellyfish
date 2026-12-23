"""章节目标锁内的受理顺序。MySQL 的历史创建时间只精确到秒。"""
from collections import defaultdict

from sqlalchemy import case, func, select

from app.models.task import Task


async def analysis_order(db, target_type, target_id, project_id):
    """同秒先按受理序号。旧任务只在有明确的同目标前驱链时排出先后。"""
    sequence = Task.input_snapshot['analysis_order'].as_integer()
    scope = [Task.kind == 'chapter_analysis', Task.target_type == target_type, Task.target_id == target_id]
    if project_id is not None:
        scope.append(Task.project_id == project_id)
    # 只读取没有序号的历史关联，不读取原文、建议或分析结果。
    legacy = await db.execute(select(
        Task.id, Task.project_id, Task.created_at, Task.retry_of_task_id,
        Task.input_snapshot['agent_request']['followup']['task_id'].as_string(),
    ).where(*scope, sequence.is_(None)))
    groups = defaultdict(dict)
    for task_id, project, created, retry, followup in legacy:
        groups[project, created][task_id] = retry or followup

    # 一个完整的旧链以末项为 0，前驱依次递减。无关联、分叉或环保留原 ID 次序。
    ranks = {}
    for parents in groups.values():
        if len(parents) < 2:
            continue
        ends = parents.keys() - set(parents.values())
        if len(ends) != 1:
            continue
        current = ends.pop()
        chain = {}
        while current in parents and current not in chain:
            chain[current] = -len(chain)
            current = parents[current]
        if len(chain) == len(parents) and current not in chain:
            ranks.update(chain)
    fallback = case(ranks, value=Task.id, else_=0) if ranks else 0
    return func.coalesce(sequence, fallback)
