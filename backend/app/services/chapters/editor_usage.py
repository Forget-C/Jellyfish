"""原文编辑任务分列模型实报与估算，不改变调用参数和预算。"""

from contextvars import ContextVar
from time import monotonic

from app.schemas.task import StageUsage, TaskUsage


EDITOR_OPERATIONS = {'chapter_idea', 'script_consistency', 'script_optimize', 'script_simplify'}
# 资产分析复用逐笔预占和终态计量，仍由原 Agent 校验候选，不走章节恢复。
ASSET_ANALYSES = {"script_character_portrait", "script_scene_info", "script_prop_info", "script_costume_info"}
APPEARANCE_TEXT_TARGETS = {"appearance_text", "library_appearance_text"}
METERED_OPERATIONS = EDITOR_OPERATIONS | ASSET_ANALYSES


def add_reported_usage(stage, usage):
    """保留估算、缺报和明确零值，缓存只累计提供方实报。"""
    for side in ('input', 'output'):
        if usage[side] is not None:
            stage[side + '_reported'] = stage.get(side + '_reported', 0) + 1
            stage[side + '_tokens'] += usage[side]
        stage['estimated_' + side] += usage['estimated_' + side] or 0
    if usage['cached'] is not None:
        stage['cached_tokens'] = (stage.get('cached_tokens') or 0) + usage['cached']
    stage['unavailable'] += int(usage['input'] is None or usage['output'] is None)


class EditorUsage:
    """终态只汇总已结算的调用，框架回调和重复读取不增加用量。"""

    def __init__(self, task_id: str, provider: str, model: str):
        self.task_id = task_id
        self.provider = provider
        self.model = model
        self.started = monotonic()

    def receipt(self, task_id: str, kind: str, progress=None) -> TaskUsage | None:
        """只为当前任务返回实际发生的用量。"""
        if task_id != self.task_id:
            return None
        stage = StageUsage().model_dump()
        for call in (progress or {}).get("calls", {}).values():
            if not call["settled"].get("requests"):
                continue
            stage['requests'] += 1
            add_reported_usage(stage, call['usage'])
        if not stage['requests']:
            return None
        elapsed = round((monotonic() - self.started) * 1000)
        stage['elapsed_ms'] = elapsed
        return TaskUsage(provider=self.provider, model=self.model, elapsed_ms=elapsed, stages={kind: stage})


active_editor_usage: ContextVar[EditorUsage | None] = ContextVar('editor_usage', default=None)
