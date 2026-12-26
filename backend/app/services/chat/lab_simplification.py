"""即时精简只允许原工具根据首笔诊断申请一次后续请求。"""

from dataclasses import dataclass

from app.agent_execution import Correction, Problem
from app.core.contracts.model_provider import DispatchStopped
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

    def register(self, request):
        request['simplification_tool'] = self.identity
        if self.retry_of:
            request.update(retry_of=self.retry_of, reason=self.reason)

    def assess(self, request, call_id, reason, response):
        """返回事务提交后交给 Agent 的指令，失败诊断不能随异常回滚。"""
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
                'tool_calls': '精简未授权工具调用',
            }
            return DispatchStopped(detail.get(reason, '精简模型未正常完成，请核实原回执'))
        self.retry_of = call_id
        return RetryDispatch(self.reason)
