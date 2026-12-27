"""分镜与导演任务共享的执行错误。"""

from app.core.contracts.directing.diagnostics import DirectingOutputDiagnostics


class DirectingOutputError(ValueError):
    """任务错误摘要可直接展示，技术诊断详情可展示对应阶段的模型响应。"""

    def __init__(self, message: str, diagnostics: DirectingOutputDiagnostics | None = None):
        """诊断保留失败响应，结构纠错另存恢复所需的草案与问题。"""
        super().__init__(message)
        self.diagnostics = diagnostics
        self.storyboard_structure: dict | None = None


class InterruptedDirection(Exception):
    """协作的后续调用中断，已核对的独立部分仍可由本人选择。"""

    def __init__(self, rejected: bool):
        super().__init__('模型拒绝本项请求，请核对后再试' if rejected else
                         '模型请求结果未核实，重试可能重复计费，请先核对原请求')
        self.code = 'submission_failed' if rejected else 'chapter_request_unknown'
        self.result: dict | None = None


class AnalysisBasisChanged(DirectingOutputError):
    """正式依据失效需终止整次分析，不能按局部输出缺口继续。"""
