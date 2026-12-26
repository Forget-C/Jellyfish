"""原文编辑任务分列模型实报与估算，不改变调用参数和预算。"""

from contextvars import ContextVar
from time import monotonic

from langchain_core.callbacks import BaseCallbackHandler

from app.schemas.task import StageUsage, TaskUsage


EDITOR_OPERATIONS = {'chapter_idea', 'script_consistency', 'script_optimize', 'script_simplify'}


class EditorUsage(BaseCallbackHandler):
    """一次执行的回调与终态共享同一计数，未返回用量的请求单独计数。"""

    def __init__(self, task_id: str, provider: str, model: str):
        self.task_id = task_id
        self.provider = provider
        self.model = model
        self.stage = StageUsage()
        self.started = monotonic()

    def on_chat_model_start(self, serialized, messages, **kwargs):
        self.stage.requests += 1
        self.stage.unavailable += 1

    def on_llm_end(self, response, **kwargs):
        if not response.generations or not response.generations[0]:
            return
        message = getattr(response.generations[0][0], 'message', None)
        usage = getattr(message, 'usage_metadata', None) or {}
        if usage.get('input_tokens') is None or usage.get('output_tokens') is None:
            return
        self.stage.unavailable -= 1
        self.stage.input_tokens += usage['input_tokens']
        self.stage.output_tokens += usage['output_tokens']
        cached = (usage.get('input_token_details') or {}).get('cache_read')
        if cached is not None:
            self.stage.cached_tokens = (self.stage.cached_tokens or 0) + cached

    def receipt(self, task_id: str, kind: str, progress=None) -> TaskUsage | None:
        """只为当前任务返回实际发生的用量。"""
        if task_id != self.task_id:
            return None
        if kind == "script_simplify":
            # 框架回调早于实际发前审批，只有原调用已结算的请求才进入回执。
            self.stage = StageUsage()
            for call in (progress or {}).get("calls", {}).values():
                if not call["settled"].get("requests"):
                    continue
                self.stage.requests += 1
                usage = call["usage"]
                self.stage.input_tokens += usage["input"] or 0
                self.stage.output_tokens += usage["output"] or 0
                if usage["cached"] is not None:
                    self.stage.cached_tokens = (self.stage.cached_tokens or 0) + usage["cached"]
                self.stage.estimated_input += usage["estimated_input"] or 0
                self.stage.estimated_output += usage["estimated_output"] or 0
                self.stage.unavailable += int(usage["input"] is None or usage["output"] is None)
        if not self.stage.requests:
            return None
        elapsed = round((monotonic() - self.started) * 1000)
        self.stage.elapsed_ms = elapsed
        return TaskUsage(provider=self.provider, model=self.model, elapsed_ms=elapsed, stages={kind: self.stage})


active_editor_usage: ContextVar[EditorUsage | None] = ContextVar('editor_usage', default=None)
