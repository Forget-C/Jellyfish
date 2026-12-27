"""原文编辑任务分列模型实报与估算，不改变调用参数和预算。"""

from contextvars import ContextVar
from time import monotonic

from app.schemas.task import StageUsage, TaskUsage


EDITOR_OPERATIONS = {'chapter_idea', 'script_consistency', 'script_optimize', 'script_simplify'}
# 资产分析复用逐笔预占和终态计量，仍由原 Agent 校验候选，不走章节恢复。
ASSET_ANALYSES = {"script_character_portrait", "script_scene_info", "script_prop_info", "script_costume_info"}
APPEARANCE_TEXT_TARGETS = {"appearance_text", "library_appearance_text"}
METERED_OPERATIONS = EDITOR_OPERATIONS | ASSET_ANALYSES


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
        stage = StageUsage()
        for call in (progress or {}).get("calls", {}).values():
            if not call["settled"].get("requests"):
                continue
            stage.requests += 1
            usage = call["usage"]
            stage.input_tokens += usage["input"] or 0
            stage.output_tokens += usage["output"] or 0
            if usage["cached"] is not None:
                stage.cached_tokens = (stage.cached_tokens or 0) + usage["cached"]
            stage.estimated_input += usage["estimated_input"] or 0
            stage.estimated_output += usage["estimated_output"] or 0
            stage.unavailable += int(usage["input"] is None or usage["output"] is None)
        if not stage.requests:
            return None
        elapsed = round((monotonic() - self.started) * 1000)
        stage.elapsed_ms = elapsed
        return TaskUsage(provider=self.provider, model=self.model, elapsed_ms=elapsed, stages={kind: stage})


active_editor_usage: ContextVar[EditorUsage | None] = ContextVar('editor_usage', default=None)
