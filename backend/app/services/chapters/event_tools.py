"""工具只操作当前任务的内存候选，最终结果仍由原文任务采用。"""
from dataclasses import asdict
import json

from langchain_core.tools import tool

from app.services.chapters.candidate_book import CandidateBook, Ownership
from app.services.directing.errors import DirectingOutputError


class EventTools:
    """冻结归属，不允许通过工具参数选择项目、章节或任务。"""

    def __init__(self, llm, inputs, left, right):
        budget = llm.budget
        self.owner = Ownership(budget.project_id, 'draft' if budget.is_draft else 'chapter',
                               budget.plan_id, budget.task_id, inputs)
        self.book = CandidateBook(self.owner, window=(left, right))
        self.charge = llm.tool

    def tools(self):
        """每次变更返回当次回执，独立查询始终返回最新状态。"""
        @tool
        def submit_events(request: str, body: dict) -> dict:
            """首次提交完整分段与事件，关系和参与者可后补。request 是本次提交唯一编号。"""
            self.charge()
            try:
                return _progress(self.book.submit(self.owner, request, body))
            except (PermissionError, ValueError):
                return {'blocked': '提交冲突、结构或原文覆盖错误，无法可靠定位'}

        @tool
        def edit_event(request: str, ref: str, value: dict | None = None, add: str | None = None) -> dict:
            """按引用替换成员，省略值撤回。向事件追加时 add 为 participants 或 relations。新提交用新编号。"""
            self.charge()
            try:
                return _progress(self.book.edit(self.owner, request, ref, value, add=add))
            except (PermissionError, ValueError):
                return {'blocked': '提交冲突或候选不可用'}

        @tool
        def event_progress() -> dict:
            """查当前事件、引用、问题与待处理范围。引用路径按原始提交从零计数。"""
            self.charge()
            return _progress(self.book.read(self.owner))

        return [submit_events, edit_event, event_progress]

    def finish(self, response):
        """一次返回和分次提交都必须通过同一候选簿。"""
        receipt = self.book.read(self.owner)
        try:
            body = json.loads(response.text)
            if receipt is None:
                receipt = self.book.submit(self.owner, 'final', body)
            elif body != {'done': True} or body['done'] is not True:
                raise ValueError
        except (ValueError, PermissionError) as error:
            raise DirectingOutputError('候选结构或原文定位未通过') from error
        if not receipt.report.complete:
            raise DirectingOutputError('事件候选仍有未核实的问题')
        return receipt.report.verified


def _progress(receipt):
    if receipt is None:
        return {'complete': False, 'pending': ['尚未提交事件']}
    report = receipt.report
    return dict(complete=report.complete, refs=receipt.refs, changed=receipt.changed,
                events=[event.model_dump(exclude_defaults=True) for event in report.verified.events],
                issues=[asdict(issue) for issue in report.issues], pending=report.pending + [i.position for i in report.issues],
                blocked=report.blocked, deviations=report.deviations)
