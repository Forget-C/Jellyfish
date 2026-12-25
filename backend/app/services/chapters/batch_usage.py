"""按同一次选章授权展示预算。请求前占用的额度不能当作已结算用量。"""
from pydantic import BaseModel

from app.services.directing.task_budget import effective_capacity


class BatchUsage(BaseModel):
    """用量中的估算 Token 单列。没有定价和账单时不推算费用。"""
    used: dict[str, float]
    pending: dict[str, float]
    remaining: dict[str, float]
    estimated: dict[str, int]


def _view(limits, used, pending, estimated):
    capacity = effective_capacity(limits, used, pending, {})
    return BatchUsage(used=used, pending=pending, remaining=capacity['remaining'], estimated=estimated)


def _chapter(task, seconds):
    state = task.storyboard_interaction or {}
    usage = state.get('budget_usage', {})
    limits = task.input_snapshot['chapter_batch']['questions'][0]['scope']['limits']['task']
    used = {key: usage.get(key, 0) for key in limits}
    elapsed = max(state.get('used_seconds', 0), state.get('previous_task_seconds', 0)
                  + state.get('receipt', {}).get('elapsed_ms', 0) / 1000)
    used['seconds'] = round(elapsed, 3)
    pending = dict.fromkeys(limits, 0)
    pending['seconds'] = max(0, round(seconds + state.get('previous_task_seconds', 0) - elapsed, 3))
    pending['requests'] = int(bool(usage.get('pending_output')))
    pending['input'] = usage.get('pending_input', 0)
    pending['output'] = usage.get('pending_output', 0)
    # 输入预留已经记在账面，输出预留在章级单列。
    used['input'] -= pending['input']
    used['requests'] -= pending['requests']
    estimated = {side: sum(stage.get('estimated_' + side, 0) for stage in usage.get('stages', {}).values())
                 for side in ('input', 'output')}
    return _view(limits, used, pending, estimated)


def batch_usage(tasks):
    """按章累计回执，关联重试携带旧用量，避免把同章旧任务再加一次。"""
    limits = tasks[0].input_snapshot['chapter_batch']['questions'][0]['scope']['limits']['operation']
    seconds = {}
    for task in tasks:
        seconds.update((task.storyboard_interaction or {}).get('operation_seconds', {}))
    chapters = {task.id: _chapter(task, seconds.get(task.id, 0)) for task in tasks}
    latest = {}
    for task in reversed(tasks):
        view = chapters[task.id]
        if previous := latest.get(task.target_id):
            for side in view.estimated:
                view.estimated[side] += previous.estimated[side]
        latest[task.target_id] = view

    def total(field, keys):
        return {key: round(sum(getattr(row, field)[key] for row in latest.values()), 3) for key in keys}

    return chapters, _view(limits, total('used', limits), total('pending', limits), total('estimated', ('input', 'output')))
