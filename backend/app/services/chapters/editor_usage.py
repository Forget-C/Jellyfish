"""原文编辑任务只记录模型实收，不改变调用参数和预算。"""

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

    def save(self, task):
        """与当前任务的成功、失败或取消在同一事务中写入。"""
        if task.id != self.task_id or not self.stage.requests:
            return
        elapsed = round((monotonic() - self.started) * 1000)
        self.stage.elapsed_ms = elapsed
        receipt = TaskUsage(provider=self.provider, model=self.model, elapsed_ms=elapsed,
                            stages={task.kind: self.stage})
        task.storyboard_interaction = {**(task.storyboard_interaction or {}), 'usage_plan': task.id,
                                       'receipt': receipt.model_dump(mode='json')}


active_editor_usage: ContextVar[EditorUsage | None] = ContextVar('editor_usage', default=None)
