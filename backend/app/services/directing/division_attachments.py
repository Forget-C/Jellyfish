"""草稿划分的可选提炼按项核验，不放宽场次和说明出处的结构约束。"""
import json
from typing import Literal

from pydantic import Field, PrivateAttr, ValidationError

from app.core.contracts.directing.common import Contract
from app.core.contracts.directing.workspace import (
    DivisionClue, DivisionExplanation, DivisionResult, DivisionSuggestion,
)


class AttachmentIssue(Contract):
    """序号按最终任务结果从一开始，未返回不推定已核实为空。"""

    field: Literal['clues', 'shooting_notes']
    status: Literal['not_returned', 'failed']
    scene_number: int | None = Field(default=None, exclude_if=lambda value: value is None)


class DraftDivisionResult(DivisionResult):
    """仅用于草稿的任务回执，旧任务可直接重读。"""

    attachment_issues: list[AttachmentIssue] = Field(default_factory=list, exclude_if=lambda value: not value)


class _Scene(DivisionSuggestion):
    # 随场次重排，不能按原下标把缺项记到其他场次。
    _issue: str | None = PrivateAttr(default=None)

    def collect_issue(self, number, issues):
        if self._issue:
            issues.append(AttachmentIssue(field='clues', status=self._issue, scene_number=number))


def _items(entry, field, contract):
    if field not in entry:
        return [], 'not_returned'
    items = entry.pop(field)
    if not isinstance(items, list) or (field == 'shooting_notes' and len(items) > 100):
        return [], 'failed'
    valid = []
    for item in items:
        try:
            valid.append(contract.model_validate(item))
        except ValidationError:
            continue
    return valid, 'failed' if len(valid) != len(items) else None


def draft_division(text, *, local):
    """仅消费模型的原契约字段。额外状态由服务端生成。"""
    data = json.loads(text)
    if not isinstance(data, dict) or not isinstance(data.get('scenes'), list):
        return DivisionResult.model_validate(data)
    notes, status = _items(data, 'shooting_notes', DivisionExplanation)
    scenes = []
    for entry in data.pop('scenes'):
        if not isinstance(entry, dict):
            raise ValueError('场次必须是对象')
        clues, issue = _items(entry, 'clues', DivisionClue)
        scene = _Scene.model_validate(entry)
        scene.clues = [item for item in clues if item.excerpt in scene.excerpt
                       and (item.kind != 'fact' or item.summary in item.excerpt)]
        if len(scene.clues) != len(clues):
            issue = 'failed'
        scene._issue = issue
        scenes.append(scene)
    division = DivisionResult.model_validate(dict(data, scenes=scenes, shooting_notes=notes))
    issues = [AttachmentIssue(field='shooting_notes', status=status)] if status else []
    result = DraftDivisionResult(**dict(division), attachment_issues=issues)
    if local:
        _check_references(result, local=True)
    return result


def finish_attachments(result):
    """按纠正、合并后的顺序标注缺项，失效的局部编号不能生效。"""
    for number, scene in enumerate(result.scenes, 1):
        scene.collect_issue(number, result.attachment_issues)
    _check_references(result, local=False)
    return result


def _check_references(result, *, local):
    # 补段只能引用本段返回的场次，不能借用全章同号场次或扩展成整章决定。
    valid = [item for item in result.shooting_notes
             if all(1 <= n <= len(result.source_notes) for n in item.source_numbers)
             and (not local if item.scene_numbers == 'chapter'
                  else item.scene_numbers and all(1 <= n <= len(result.scenes) for n in item.scene_numbers))]
    if len(valid) != len(result.shooting_notes):
        result.shooting_notes = valid
        issue = AttachmentIssue(field='shooting_notes', status='failed')
        if issue not in result.attachment_issues:
            result.attachment_issues.append(issue)
