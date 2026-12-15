"""章节智能任务的额度由 Worker 分配，模型仅能读取剩余量。"""

from contextlib import asynccontextmanager

from langchain.agents.middleware import wrap_model_call
from langchain_core.messages import AIMessage
from langchain_core.utils.function_calling import convert_to_openai_tool

from app.services.chat.execution_budget import ExecutionBudget
from app.services.directing.errors import DirectingOutputError


TOOL_LIMIT = 16
CORRECTION_LIMIT = 2
INPUT_LIMIT = 1_048_576
OUTPUT_LIMIT = 65_536

# 同一场次的所有内部批次共用该任务的请求数和执行秒数。
LIMITS = {
    'local_repair': (8, 180),
    'directing_storyboard': (30, 600),
    'directing_object_organize': (12, 300),
    'directing_divide': (6, 180),
    'directing_chapter_clues': (6, 180),
    'directing_note_extract': (5, 120),
    'directing_object_extract': (5, 120),
}


class BudgetExceeded(DirectingOutputError):
    """区分应停止后续批次的额度错误与单批格式错误。"""


class ChapterBudget(ExecutionBudget):
    """一次任务独占一个计数器，跨同步模型步骤复用。"""

    @classmethod
    def for_task(cls, task, worker_seconds):
        """整场重做仍按完整生成计量，带已有候选的定向修改按局部修复计量。"""
        if task.kind not in LIMITS or not (task.target_type or '').startswith('storyboard_'):
            return None
        kind = 'local_repair' if task.input_snapshot.get('chapter_candidate') else task.kind
        return cls(kind, worker_seconds, task.storyboard_interaction or {})

    def __init__(self, kind, worker_seconds, state):
        self.requests, seconds = LIMITS[kind]
        super().__init__(min(worker_seconds, seconds), used_seconds=state.get('used_seconds', 0))
        self.by_issue = kind == 'directing_storyboard'
        self.local = None
        self.progress = ''
        self.usage = {'tools': 0, 'scopes': [], 'corrections': 0, 'requests': 0, 'input': 0, 'output': 0, **(state.get('budget_usage') or {})}
        self.output_key = 'max_tokens'
        self.output_cap = OUTPUT_LIMIT

    def configure_output(self, params, capability):
        """保留提供方和模型的更小输出限制，不同时发送多个同义参数。"""
        for key in ('max_completion_tokens', 'max_output_tokens', 'max_tokens'):
            if params.get(key):
                self.output_key = key
                break
        self.output_cap = min(capability.max_output_tokens or OUTPUT_LIMIT, params.get(self.output_key) or OUTPUT_LIMIT)

    def model_middleware(self):
        @wrap_model_call
        async def account(request, handler):
            system = self.model_system_message(request.system_message)
            tools = [convert_to_openai_tool(tool) for tool in request.tools]
            estimate, options = self.start_request([system, *request.messages], tools)
            response = await handler(request.override(system_message=system, model_settings={**request.model_settings, **options}))
            self.finish_request(next(item for item in response.result if isinstance(item, AIMessage)), estimate)
            return response
        return account

    def model_system_message(self, original):
        message = super().model_system_message(original)
        used = self.usage['requests']
        limit = '按问题分别限制' if self.by_issue else str(CORRECTION_LIMIT)
        text = (f'任务预算：模型请求 {used}/{self.requests}，剩余 {self.requests - used} 次，'
                f'执行时间 {int(self.used_seconds)}/{self.limit_seconds} 秒。'
                f"工具 {self.usage['tools']}/{TOOL_LIMIT}。"
                f"自主修正 {self.usage['corrections']}/{limit}。"
                f"输入 Token {self.usage['input']}/{INPUT_LIMIT}，输出 Token {self.usage['output']}/{OUTPUT_LIMIT}。")
        text += self.progress
        if self.local:
            text += f'局部修复还可请求 {self.local.requests - self.local.usage["requests"]} 次、执行 {int(self.local.remaining_seconds)} 秒，受任务总剩余额度约束。'
        return message.model_copy(update={'content': f'{message.content}\n{text}'})

    def tool(self):
        """工具调用与触发它的模型请求独立计数。"""
        self.check()
        if self.usage['tools'] >= TOOL_LIMIT:
            raise BudgetExceeded('任务工具次数已达上限')
        self.usage['tools'] += 1

    @asynccontextmanager
    async def repair(self, scope):
        """同一问题只尝试一次，修复和复查不得超出两层预算。"""
        self.correct()
        self.usage['scopes'].append(scope)
        self.local = ChapterBudget('local_repair', self.remaining_seconds, {})
        try:
            async with self.local.timeout():
                yield
        finally:
            self.local = None

    def correct(self):
        """分镜由问题范围控制，其他任务所有批次共用修正轮次。"""
        if not self.by_issue and self.usage['corrections'] >= CORRECTION_LIMIT:
            raise BudgetExceeded('任务自主修正轮次已达上限')
        self.usage['corrections'] += 1

    def start_request(self, messages, tools=()):
        """每次调用前扣减，包括格式纠错。"""
        self.check()
        if self.usage['requests'] >= self.requests:
            raise BudgetExceeded('任务模型请求次数已达上限')
        # 不依赖特定模型的分词器。先按 UTF-8 字节预留，收到提供方用量后再结算。
        estimate = sum(len(str(message).encode()) for message in messages) + len(str(tools).encode())
        if self.usage['input'] + estimate > INPUT_LIMIT:
            raise BudgetExceeded('任务输入 Token 额度不足')
        remaining = OUTPUT_LIMIT - self.usage['output']
        if remaining <= 0:
            raise BudgetExceeded('任务输出 Token 额度已用尽')
        if self.local:
            self.local.start_request(messages, tools)
        self.usage['requests'] += 1
        self.usage['input'] += estimate
        return estimate, {self.output_key: min(remaining, self.output_cap)}

    def finish_request(self, response, estimate):
        """流式接口未返回用量时沿用预留和输出估算。"""
        usage = getattr(response, 'usage_metadata', None) or {}
        self.usage['input'] += (usage.get('input_tokens') or estimate) - estimate
        self.usage['output'] += usage.get('output_tokens') or len(str(response.content).encode()) + len(str(getattr(response, 'tool_calls', '')).encode())
        self.check()


class BudgetedModel:
    """同步章节任务在有界线程内调用。"""

    def __init__(self, model, budget):
        self.model = model
        self.budget = budget

    def invoke(self, messages):
        """保留原始消息，纠错时重新报告实际余量。"""
        if any(isinstance(message, AIMessage) for message in messages):
            self.budget.correct()
        system = self.budget.model_system_message(messages[0])
        request = [system, *messages[1:]]
        estimate, options = self.budget.start_request(request)
        response = self.model.invoke(request, **options)
        self.budget.finish_request(response, estimate)
        return response
