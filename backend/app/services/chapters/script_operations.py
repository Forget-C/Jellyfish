"""计算章节一致性检查及限域修复，供新任务和历史任务复用。"""
import json
from dataclasses import dataclass
from difflib import SequenceMatcher
from typing import Any

from fastapi import HTTPException

from app.chains.agents import ConsistencyCheckerAgent, ScriptOptimizerAgent
from app.core.integrations.media_provider import ProviderDataError
from app.schemas.skills.common import EvidenceSpan
from app.schemas.skills.script_processing import CheckedRepair, ScriptConsistencyCheckResult, ScriptConsistencyIssue, ScriptOptimizationResult
from app.schemas.source_explanations import SOURCE_POLICY_VERSION
from app.services.story_facts.coverage import Selection, Span, locate_selections
from app.services.chapters.explanations import source_version, validate_explanations


def _source_anchor(text: str, issue: ScriptConsistencyIssue) -> EvidenceSpan:
    """以冻结稿核实摘录和全章码点位置。缺位置仅接受唯一命中。"""
    anchor = issue.evidence[0] if issue.evidence else EvidenceSpan(chunk_id="source")
    selection = Selection("source", issue.excerpt, offset=anchor.start_char)
    location, = locate_selections(text, {"source": (0, len(text))}, [selection])
    invalid_source = len(issue.evidence) > 1 or anchor.chunk_id != "source"
    if (invalid_source or not issue.excerpt.strip()
            or isinstance(location, str) or anchor.end_char not in (None, location[1])
            or anchor.quote not in (None, issue.excerpt)):
        raise ProviderDataError("一致性检查结果无效，无法核实问题的原文位置")
    return EvidenceSpan(chunk_id="source", start_char=location[0], end_char=location[1], quote=issue.excerpt)


def check_consistency(llm, run_args: dict[str, Any], *, received: str | None = None) -> ScriptConsistencyCheckResult:
    """执行 consistency 的冻结输入，只返回生成结果。"""
    text = str(run_args.get("script_text") or "")
    explanations = run_args.get('source_explanations') or []
    validate_explanations(explanations, text)
    version = source_version(text)
    valid, pending = [], []
    for item in explanations:
        adopted = item['source_version'] == version and item.get('policy_version') == SOURCE_POLICY_VERSION
        (valid if adopted else pending).append(item)
    scope = {'adopted': valid, 'review_only': pending}
    if received is None:
        result = ConsistencyCheckerAgent(llm).extract(script_text=text, explanations=json.dumps(scope, ensure_ascii=False))
    else:
        result = ConsistencyCheckerAgent.parse_received(received)
    required = {index for index, line in enumerate(text.split("\n"), 1) if line.strip()}
    checked = result.checked_lines
    if (checked is None or len(set(checked)) != len(checked) or not set(checked) <= required
            or result.has_issues != bool(result.issues)):
        raise ProviderDataError("一致性检查结果无效，请重新检查")
    if missing := required.difference(checked):
        raise ProviderDataError(f"一致性检查部分未查，第 {min(missing)} 行起仍有 {len(missing)} 行未核对")
    for issue in result.issues:
        if issue.issue_type == 'explanation_scope' and issue.target != 'explanation':
            raise ProviderDataError('一致性检查结果无效，解释问题须定位到具体解释，不能作为正文问题')
        if issue.target == 'explanation' and issue.explanation_id not in {item['id'] for item in explanations}:
            raise ProviderDataError('一致性检查结果无效，检查引用了不存在的补充解释')
        if not issue.description.strip() or not issue.suggestion.strip():
            raise ProviderDataError('一致性检查结果无效，缺少问题说明或建议')
        if issue.target == 'source':
            issue.evidence = [_source_anchor(text, issue)]
            issue.affected_lines = None
    # 仅建议把正常指代写得更明确，不属于文字异常。保留真实歧义、冲突及解释问题。
    issues = [issue for issue in result.issues if not (
        issue.target == 'source' and issue.issue_type == 'character_confusion' and issue.classification == 'optional'
    )]
    if len(issues) != len(result.issues):
        result.summary = None
        result.issues = issues
        result.has_issues = bool(issues)
    result.review_version = source_version(json.dumps(explanations, ensure_ascii=False, sort_keys=True, separators=(',', ':')))
    result.policy_version = SOURCE_POLICY_VERSION
    result.check_scope = 'source_consistency'
    result.source_version = source_version(text)
    result.explanation_version = source_version(json.dumps(valid, ensure_ascii=False, sort_keys=True, separators=(',', ':')))
    return result


@dataclass
class RepairScope:
    """本章全文可读，仅已确认的摘录并集可写。"""

    source: str
    writable: list[Span]

    def allows(self, candidate: str) -> bool:
        """逐项核对差异。插入可在两端，删除和替换必须完整落在同一连续授权内。"""
        changes = SequenceMatcher(None, self.source, candidate, autojunk=False).get_opcodes()
        return all(any(left <= start <= end <= right for left, right in self.writable)
                   for tag, start, end, _, _ in changes if tag != 'equal')


class _AnchorConflict(ValueError):
    """选择与检查位置冲突，区别于没有选择可修复的问题。"""


def repair_scope(source: str, issues: list[dict]) -> RepairScope:
    """只按原检查的码点位置定位摘录。旧稿无位置时仍须唯一匹配。"""
    if not source or not issues:
        raise ValueError('原文或选段为空，请重新检查')
    selections = []
    for index, item in enumerate(issues, 1):
        excerpt = item.get('excerpt', '')
        evidence = item.get('evidence') or []
        offset = None
        if evidence:
            anchor = evidence[0]
            offset = anchor.get('start_char')
            invalid_offset = not isinstance(offset, int) or isinstance(offset, bool)
            if (len(evidence) != 1 or anchor.get('chunk_id') != 'source'
                    or invalid_offset or anchor.get('end_char') != offset + len(excerpt)
                    or anchor.get('quote') != excerpt):
                raise _AnchorConflict(f'选中问题 {index} 的原文位置无效，请重新检查')
        selections.append(Selection('source', excerpt, offset=offset))
    locations = locate_selections(source, {'source': (0, len(source))}, selections)
    spans = []
    for index, location in enumerate(locations, 1):
        if isinstance(location, str):
            reason = {'ambiguous': '匹配多处原文', 'empty_quote': '为空'}.get(location, '找不到对应原文')
            raise ValueError(f'选中问题 {index} 的摘录{reason}，请重新检查')
        spans.append(location)
    merged: list[Span] = []
    for left, right in sorted(spans):
        if merged and left <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(right, merged[-1][1]))
        else:
            merged.append((left, right))
    return RepairScope(source, merged)


def optimize_source(llm, run_args: dict[str, Any], *, received: str | None = None) -> CheckedRepair:
    """执行 optimize 的冻结输入，只返回生成结果。"""
    try:
        result = ScriptOptimizationResult.model_validate_json(received) if received is not None else ScriptOptimizerAgent(llm).extract(
            script_text=str(run_args.get("script_text") or ""),
            consistency_json=json.dumps(dict(run_args.get("consistency") or {}), ensure_ascii=False),
            explanations=json.dumps(run_args.get("source_explanations") or [], ensure_ascii=False),
        )

        if not result.optimized_script_text.strip() or '\x00' in result.optimized_script_text:
            raise ValueError('修复稿不可用')
    except ValueError as exc:
        raise ProviderDataError("任务处理失败，无法读取完整修复稿。请返回原检查报告核对，建议未应用。") from exc
    result = CheckedRepair(**result.model_dump())
    consistency = run_args.get('consistency') or {}
    source = run_args['script_text']
    if consistency.get('check_scope') == 'source_consistency':
        scope = repair_scope(source, consistency.get('issues', []))
        if not scope.allows(result.optimized_script_text):
            result.rejection_reason = 'outside_selection'
            result.rejected_text = result.optimized_script_text
            result.optimized_script_text = ''
            result.change_summary = ''
    result.review_version = consistency.get('review_version')
    result.policy_version = consistency.get('policy_version')
    result.source_text = source
    result.explanation_version = consistency.get('explanation_version')
    return result


def validate_repair_input(
    script_text: str, consistency: dict, source_explanations: list[dict] | None,
) -> list[dict]:
    """核对检查依据和授权的原文选区，返回有效的补充解释。"""
    if consistency.get('check_scope') != 'source_consistency' or consistency.get('policy_version') != SOURCE_POLICY_VERSION:
        raise HTTPException(409, '旧版检查结果不能用于新修复，请重新检查')
    if consistency.get('source_version') != source_version(script_text):
        raise HTTPException(409, '检查依据已变化，请重新检查')
    validate_explanations(source_explanations or [], script_text)
    review_version = source_version(json.dumps(source_explanations or [], ensure_ascii=False, sort_keys=True, separators=(',', ':')))
    if consistency.get('review_version') != review_version:
        raise HTTPException(409, '检查时的解释内容已变化，请重新检查')
    valid = [item for item in source_explanations or [] if item['source_version'] == source_version(script_text) and item.get('policy_version') == SOURCE_POLICY_VERSION]
    version = source_version(json.dumps(valid, ensure_ascii=False, sort_keys=True, separators=(',', ':')))
    if consistency.get('explanation_version') != version:
        raise HTTPException(409, '补充解释已变化，请重新检查')
    issues = consistency.get('issues') or []
    if not isinstance(issues, list) or not issues or any(
        not isinstance(item, dict)
        or item.get('target', 'source') != 'source'
        or item.get('issue_type') == 'explanation_scope'
        or item.get('resolution') != 'repair'
        or (item.get('classification') == 'ambiguity' and not str(item.get('instruction', '')).strip())
        for item in issues
    ):
        raise HTTPException(422, '请先确认并选择需要修复的原文异常')
    try:
        repair_scope(script_text, issues)
    except _AnchorConflict as exc:
        raise HTTPException(409, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    return valid
