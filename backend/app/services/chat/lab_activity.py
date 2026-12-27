"""实验室宿主只在同一轮次或任务的持锁事务中推进原有累计层。"""

from time import time_ns

from app.services.execution_limits import OPERATION_LIMITS


def activity_start():
    """每次领取只从新执行者开始工作时起算。"""
    return time_ns() // 1_000_000


def account_activity(state, start):
    # 同一租约内模型、工具、重试与核验共享一个游标，持锁推进一次即为活跃区间并集。
    previous = max(start, state.get('active_through_ms', 0))
    end = max(previous, activity_start())
    layers = dict(state.get('layers', {}))
    updated = {**state, 'layers': layers, 'active_through_ms': end}
    delta = end - previous
    for name, field in (('task', 'active_ms'), ('operation', 'operation_active_ms')):
        layer = layers.get(name)
        if layer is None:
            layer = {'limits': state['limits']}
        settled = layer.get('settled', {})
        used = max(state.get(field, 0), settled.get('seconds', 0) * 1000) + delta
        updated[field] = used
        if used >= 1000:
            layer = {**layer, 'settled': {**settled, 'seconds': used // 1000}}
        layers[name] = layer
    return updated


def start_analysis(task):
    """后台精简从真正领取开始计时，不包括排队或重领前空档。"""
    if task.target_type == 'experiment_session' and task.kind == 'script_simplify' and task.execution_progress:
        task.execution_progress = {**task.execution_progress, 'active_since_ms': activity_start()}


def analysis_activity(state, root):
    """受理、任务相互独立。关联重试仍把操作时间写回原任务。"""
    origin = root.execution_progress
    combined = {**state, 'limits': OPERATION_LIMITS}
    if 'operation_active_ms' in origin:
        combined['operation_active_ms'] = origin['operation_active_ms']
    result = account_activity(combined, state['active_since_ms'])
    result.pop('limits')
    return result


def split_operation(state, original):
    """关联载体只保留本地层。操作层和操作计时一并归还原载体。"""
    local = {**state, 'layers': {'task': state['layers']['task']}}
    layers = {**original.get('layers', {}), 'operation': state['layers']['operation']}
    root = {**original, 'layers': layers}
    if 'operation_active_ms' in local:
        root['operation_active_ms'] = local.pop('operation_active_ms')
    return local, root
