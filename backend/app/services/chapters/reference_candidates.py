"""按原文位置复核本次任务的指代候选。仅返回可供章节事务采用的独立部分。"""
import json

from langchain_core.tools import tool

from app.core.contracts.source_analysis import AnalysisResult, Passage, ReadingReference, ReferenceReading
from app.services.chapters.analysis import locate_references, quote_offset
from app.services.chapters.analysis_scope import covered
from app.services.chapters.history import propagate_uncertainty
from app.services.chapters.source_mentions import locate_mentions


def _span(row):
    return row['start'], row['end']


def _unique(pairs):
    data = dict(pairs)
    if len(data) != len(pairs):
        raise ValueError('字段重复')
    return data


def _anchor(text, item):
    excerpt = item.get('excerpt')
    occurrence = item.get('occurrence', 1)
    if not isinstance(excerpt, str) or not excerpt.strip() or type(occurrence) is not int or occurrence < 1:
        raise ValueError
    start = quote_offset(text, excerpt, occurrence)
    if 'occurrence' not in item and text.find(excerpt, start+1) >= 0:
        raise ValueError
    return start, start + len(excerpt)


def _locate(inputs, ids, item, span):
    try:
        ref = ReadingReference.model_validate(item, strict=True)
    except ValueError:
        return None, 'invalid_structure'
    if not set(ref.targets + ref.candidates) <= ids:
        return None, 'unknown_identity'
    text = inputs.raw_text
    try:
        passage = Passage(category='剧情正文', excerpt=text, references=[ref])
        rows = locate_references([(passage, 0)], [], inputs, 0, len(text))
    except ValueError:
        return None, 'invalid_reference_or_evidence'
    if not rows:
        return None, 'protected'
    row = rows[0]
    if _span(row) != span or any(not covered(r, inputs.authorized) for r in [row, *row['evidence']]):
        return None, 'outside_scope'
    if row['concealed']:
        support, restriction = row['evidence'][:-1], row['evidence'][-1]
        if restriction in support or not any(_span(e) != span for e in support):
            return None, 'invalid_disclosure'
        restriction['purpose'] = '暂不揭示'
    return row, None


def _check(inputs, items, reading, deviations):
    """逐处核验后沿精确引用传播失效，未返回的位置沿用原值。"""
    text = inputs.raw_text
    ids = {row['id'] for row in inputs.identities}
    mentions, problems = locate_mentions(text, inputs.authorized, reading.mentions, ids,
                                         inputs.prior.get('source_mentions', []))
    previous = {_span(r): r for r in inputs.prior.get('references', [])}
    candidates, errors, issues = {}, {}, []
    for index, item in enumerate(items):
        try:
            span = _anchor(text, item if isinstance(item, dict) else {})
        except ValueError:
            issues.append(dict(index=index, issue='ambiguous_or_missing_position'))
            continue
        row, error = _locate(inputs, ids, item, span)
        if error:
            errors[span] = error
        elif span in candidates and row != candidates[span]:
            errors[span] = 'conflict'
        elif previous.get(span, {}).get('certainty') == '已确定' and row['certainty'] != '已确定':
            errors[span] = 'weaker_than_previous'
        else:
            candidates[span] = row
    changed = True
    while changed:
        changed = False
        for span, row in candidates.items():
            if span not in errors and any(_span(e) in errors for e in row['evidence']):
                errors[span] = 'dependency'
                changed = True
    verified = {k: row for k, row in candidates.items() if k not in errors}
    issues.extend(dict(start=a, end=b, excerpt=text[a:b], issue=reason) for (a, b), reason in sorted(errors.items()))
    propagate_uncertainty([*inputs.identities, {'references': list(verified.values())}])
    kept = previous | verified
    revisable = sorted(a for (a, _), error in errors.items() if error not in ('protected', 'outside_scope'))
    progress = dict(revisable=revisable, submitted=len(items), verified=sorted(a for a, _ in verified), issues=issues,
                    deviations=deviations, complete=False, semantic_quality='unverified')
    return AnalysisResult(classifications=[], source_mentions=mentions, mention_issues=problems,
                          references=[kept[key] for key in sorted(kept)], reference_progress=progress)


class ReferenceSubmissions:
    """仅持有当前任务未采用的候选。每次从完整候选集复算，恢复时按回包顺序重建。"""

    def __init__(self, inputs):
        self.inputs = inputs
        self.items = []
        self.mentions = []
        self.deviations = []
        self.revisable = set()
        self.correcting = False

    def submit(self, reply, *, final=False):
        """只在明确指定有误位置时替换候选。未修复的冲突、遗漏不能借删除变成成功。"""
        body = json.loads(reply, object_pairs_hook=_unique)
        if not isinstance(body, dict):
            raise ValueError
        deviations = list(self.deviations)
        if body.get('note') in ('已检查', '核对完毕', '提交完毕'):
            deviations.append('note')
            del body['note']
        items = body.pop('references', [])
        revise = body.pop('revise', [])
        if (not isinstance(items, list) or not isinstance(revise, list)
                or any(type(key) is not int or key not in self.revisable for key in revise)):
            raise ValueError
        reading = ReferenceReading.model_validate(body)
        reading.mentions = self.mentions + reading.mentions
        kept = self.items
        if revise:
            def start(item):
                try:
                    return _anchor(self.inputs.raw_text, item if isinstance(item, dict) else {})[0]
                except ValueError:
                    return None

            if not set(revise) <= {start(item) for item in items if isinstance(item, dict) and item.get('targets')}:
                raise ValueError
            kept = [item for item in kept if start(item) not in revise]
        combined = kept + items
        result = _check(self.inputs, combined, reading, deviations)
        progress = result.reference_progress
        if final and not (progress['verified'] or result.source_mentions and reading.mentions):
            raise ValueError
        self.items = combined
        self.mentions = reading.mentions
        self.deviations = deviations
        self.revisable = set(progress['revisable'])
        self.correcting = bool(progress['issues'])
        return result

    def as_tool(self, llm):
        """与第一次提交共用校验。保存工具计量时同时记录该回包已计数，恢复只复算。"""
        @tool
        def submit_references(body: str) -> dict:
            """按批验证指代 JSON 字符串 body，返回已核验位置、问题与可修正起点。此时未采用。"""
            response = llm.budget.current_response
            if not response.get('references_metered'):
                response['references_metered'] = True
                llm.tool()
            try:
                result = self.submit(body)
            except ValueError:
                self.correcting = True
                return dict(issue='invalid_submission', revisable=sorted(self.revisable))
            return dict(result.reference_progress, mention_issues=result.mention_issues)
        return submit_references
