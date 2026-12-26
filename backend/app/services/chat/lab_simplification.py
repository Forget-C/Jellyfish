"""即时精简只允许原工具根据首笔诊断申请一次后续请求。"""

from dataclasses import dataclass

from app.agent_execution import Correction, Problem
from app.core.contracts.model_provider import DispatchStopped
from app.schemas.skills.script_processing import ScriptSimplificationResult
from app.services.chapters.simplification import validate_simplification
from app.services.llm.task_dispatch import RetryDispatch


class RepairDraft(DispatchStopped):
    """原稿仅在本轮同步调用中传给修复请求，不写入诊断。"""

    def __init__(self, draft):
        super().__init__('structure_correction')
        self.draft = draft


@dataclass
class SimplificationDispatch:
    """每个工具实例只接受明确的再次申请，框架自行回退一律停止。"""

    identity: str
    retry_of: str | None = None
    reason: str | None = None

    def correction(self, state):
        previous = [key for key, request in state.get('requests', {}).items()
                    if request.get('simplification_tool') == self.identity]
        if previous != ([self.retry_of] if self.retry_of else []):
            raise DispatchStopped('精简请求已处理，请核实原回执')
        if self.reason != 'structure_correction':
            return None
        problem = Problem(state['goal'], self.identity, 'simplify_script', 'invalid_json', state['input'])
        return Correction(self.retry_of, 'structure', frozenset({problem}))

    def register(self, request, body):
        tools = body.get('tools') or []
        if len(tools) == 1 and tools[0].get('type') == 'function':
            schema = tools[0].get('function', tools[0]).get('name')
            if schema == ScriptSimplificationResult.__name__:
                request['output_tool'] = schema
        request['simplification_tool'] = self.identity
        if self.retry_of:
            request.update(retry_of=self.retry_of, reason=self.reason)

    @staticmethod
    def _structured_result(request, response):
        """LangChain 的 ToolStrategy 用唯一的输出声明返回稿件，不授予其他工具。"""
        calls = response.choices[0].tool_calls
        if request.get('output_tool') != ScriptSimplificationResult.__name__ or len(calls) != 1:
            return DispatchStopped('精简未授权工具调用')
        call = calls[0]
        function = call.get('function') if isinstance(call, dict) else None
        if (not isinstance(function, dict) or call.get('type') != 'function'
                or function.get('name') != request['output_tool']):
            return DispatchStopped('精简未授权工具调用')
        try:
            ScriptSimplificationResult.model_validate_json(function.get('arguments'))
        except ValueError:
            request['validation'] = 'invalid_structure'
            return DispatchStopped('精简稿结构无效，请核对模型输出格式后重试')
        request['validation'] = 'valid'
        return None

    def assess(self, request, call_id, reason, response):
        """返回事务提交后交给 Agent 的指令，失败诊断不能随异常回滚。"""
        if reason == 'tool_calls':
            return self._structured_result(request, response)
        if reason == 'unavailable' and not self.retry_of:
            self.reason = 'technical_retry'
        elif reason == 'stop':
            diagnosis, error = validate_simplification(response)
            request['validation'] = diagnosis
            if not error:
                return None
            if self.retry_of or diagnosis not in ('invalid_structure', 'structure_correction_denied'):
                return error
            if diagnosis == 'structure_correction_denied':
                request['validation'] = 'invalid_json'
                self.reason = 'structure_correction'
                self.retry_of = call_id
                return RepairDraft(response.choices[0].text)
            self.reason = 'plain_fallback'
        else:
            detail = {
                'unsent': '精简请求未发送，请核对接入参数',
                'rate_limited': '精简模型请求受到限流',
                'unknown': 'LAB_DISPATCH_UNKNOWN',
                'partial': 'LAB_DISPATCH_UNKNOWN',
                'sent': 'LAB_DISPATCH_UNKNOWN',
                'refusal': '精简模型拒绝生成',
            }
            return DispatchStopped(detail.get(reason, '精简模型未正常完成，请核实原回执'))
        self.retry_of = call_id
        return RetryDispatch(self.reason)
