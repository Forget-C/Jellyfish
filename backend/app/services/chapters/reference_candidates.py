"""按原文位置复核本次任务的指代候选。仅返回可供章节事务采用的独立部分。"""
import json
from collections import Counter
from graphlib import CycleError, TopologicalSorter

from langchain_core.tools import tool

from app.core.contracts.source_analysis import AnalysisResult, Passage, ReadingReference, ReferenceReading
from app.services.chapters.analysis import locate_references, quote_offset
from app.services.chapters.analysis_scope import covered
from app.services.chapters.history import propagate_uncertainty
from app.services.chapters.reference_support import disputed_reference, retain_support
from app.services.chapters.role_changes import supported_role
from app.services.chapters.source_mentions import locate_mentions
from app.services.story_facts.source_units import source_units


def _span(row):
    return row['start'], row['end']


def _unique(pairs):
    data = dict(pairs)
    if len(data) != len(pairs):
        raise ValueError('字段重复')
    return data


def _integer(value):
    return isinstance(value, int) and not isinstance(value, bool)


def _anchor(text, item):
    excerpt = item.get('excerpt')
    occurrence = item.get('occurrence', 1)
    if not isinstance(excerpt, str) or not excerpt.strip() or not _integer(occurrence) or occurrence < 1:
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
    for quote, located in zip(ref.evidence, row['evidence'], strict=True):
        if not isinstance(quote, str):
            located.update(quote.model_dump(exclude={'occurrence', 'excerpt'}, exclude_defaults=True))
    if any(e.get('purpose') == '反证' for e in row['evidence']) and row['certainty'] == '已确定':
        row['certainty'] = '有倾向'
    return _check_scope_and_disclosure(row, span, inputs.identities)


def competing_participants(row, identities):
    """跨角色的场景总述只能证明在场。没有进一步定位时，不能从多方中挑出某人或一组。"""
    if row.get('explanation_ids') or row['origin'] != '模型推断':
        return False
    support = [cite for cite in row['evidence'] if not cite.get('purpose')]
    if not support or any(cite.get('condition') for cite in support):
        return False
    people = [person for person in identities if (person.get('attributes') or {}).get('kind') == 'person']
    if not set(row['targets']) <= {person['id'] for person in people}:
        return False
    for cite in support:
        participants = set()
        for person in people:
            stages = [role['id'] for role in person.get('roles', [])
                      if cite['start'] <= role['start'] and role['end'] <= cite['end']]
            if stages:
                participants.update((person['id'], stage) for stage in stages)
            elif cite['start'] <= person['start'] and person['end'] <= cite['end']:
                participants.add((person['id'], None))
        # 两方之间有明确语序的动作可作为上下文。多方竞争需要更具体的出处或解释。
        if len(participants) <= max(2, len(row['targets'])):
            return False
    return True


def _check_scope_and_disclosure(row, span, identities):
    if row['certainty'] == '已确定' and competing_participants(row, identities):
        row['certainty'] = '有倾向'
    if row['scope'] == '群体本身':
        # 目标数量已经过校验，单个已知人物也不能替代群体。
        target = next(candidate for candidate in identities if candidate['id'] == row['targets'][0])
        if (target.get('attributes') or {}).get('kind') != 'group':
            return None, 'group_identity_required'
    groups = {}
    for citation in row['evidence']:
        group = citation.get('group', 1)
        if groups.setdefault(_span(citation), group) != group:
            return None, 'duplicate_source'
    if any(group != 1 for group in groups.values()) and (row['concealed'] or span in groups):
        return None, 'invalid_reference_or_evidence'
    # 独立组可能单独保留，每组都要有本层视角依据，不能仅凭外层姓名确定我或你。
    if row['excerpt'] in ('我', '你') and row['certainty'] == '已确定':
        contextual = {e.get('group', 1) for e in (row['evidence'][:-1] if row['concealed'] else row['evidence'])
                      if e.get('condition') and not e.get('purpose') and _span(e) != span}
        if set(groups.values()) - contextual:
            row['certainty'] = '有倾向'
    if row['concealed']:
        support, restriction = row['evidence'][:-1], row['evidence'][-1]
        if row['certainty'] != '已确定' or restriction in support or not any(_span(e) != span for e in support):
            return None, 'invalid_disclosure'
        restriction['purpose'] = '暂不揭示'
    return row, None


def _check(inputs, items, reading, deviations, withdrawn):
    """逐处核验后沿精确引用传播失效，未返回的位置沿用原值。"""
    text = inputs.raw_text
    ids = {row['id'] for row in inputs.identities}
    mentions, problems = locate_mentions(text, inputs.authorized, reading.mentions, ids,
                                         inputs.prior.get('source_mentions', []))
    # 同处身份疑问优先，不能通过缩短摘录或跨批次递交绕开。
    questions = [item for item in mentions if item.get('question')]
    previous = {}
    for prior in inputs.prior.get('references', []):
        row = dict(prior)
        if disputed_reference(row, questions):
            row['needs_review'] = True
        previous[_span(row)] = row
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
        elif disputed_reference(row, questions):
            errors[span] = 'identity_question'
        elif span in candidates and row != candidates[span]:
            errors[span] = 'conflict'
        elif previous.get(span, {}).get('certainty') == '已确定' and row['certainty'] != '已确定':
            errors[span] = 'weaker_than_previous'
        else:
            candidates[span] = row
    for span in set(candidates) | set(errors):
        if span[0] in withdrawn:
            errors[span] = 'withdrawn'
    for span, old in previous.items():
        if span not in candidates and covered(old, inputs.authorized) and not old.get('needs_review'):
            errors.setdefault(span, 'omitted')
    # 单独摘录自身已在定位时降为倾向。不同注解不能相互证明，相关下游一起暂缓。
    graph = TopologicalSorter()
    for span, row in candidates.items():
        graph.add(span, *(_span(e) for e in row['evidence'] if _span(e) != span))
    try:
        graph.prepare()
    except CycleError:
        # 无环部分仍能按依赖顺序校验。
        pass
    remaining = set(candidates)
    while graph.is_active():
        ready = graph.get_ready()
        for span in ready:
            if span in remaining:
                remaining.remove(span)
                if not retain_support(candidates[span], lambda e: _span(e) in errors):
                    errors.setdefault(span, 'dependency')
        graph.done(*ready)
    for span in remaining:
        errors.setdefault(span, 'circular_dependency')
    verified = {k: row for k, row in candidates.items() if k not in errors}
    issues.extend(dict(start=a, end=b, excerpt=text[a:b], issue=reason) for (a, b), reason in sorted(errors.items()))
    # 未重新提交的旧断点不能重新变成普通原句。只传递状态，不修改旧注解。
    pending = [dict(row, certainty='有倾向', evidence=[]) for key, row in previous.items()
               if key not in verified and (row.get('needs_review') or row.get('certainty') != '已确定'
                                            or row.get('scope') == '部分成员未知')]
    propagate_uncertainty([*inputs.identities, {'references': pending + list(verified.values())}])
    stages = {person['id']: person['roles'] for person in inputs.identities if 'roles' in person}
    for (a, b), row in verified.items():
        roles = stages.get(row['targets'][0]) if len(row['targets']) == 1 else None
        stage = supported_role(row, roles or [])
        if row.pop('role_id', None) and not stage:
            issues.append(dict(start=a, end=b, excerpt=row['excerpt'], issue='unsupported_role'))
        if roles is not None and row['certainty'] == '已确定':
            row['role_id'] = stage
    kept = previous | verified
    # 同起点不同长度不能仅凭起点选择，避免修正误删相邻表达。
    anchors = Counter(a for a, _ in set(candidates) | set(errors))
    revisable = sorted(a for (a, _), error in errors.items()
                       if error not in ('protected', 'outside_scope', 'omitted', 'identity_question') and anchors[a] == 1)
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
        self.revisable = {}
        self.correcting = False
        self.units = {i for i, (a, b) in enumerate(source_units(inputs.raw_text).values(), 1)
                      if inputs.raw_text[a:b].strip()}
        self.checked = set()
        self.withdrawn = set()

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
        checked = body.pop('checked', [])
        if not isinstance(checked, list) or any(not _integer(i) or i not in self.units for i in checked):
            raise ValueError
        revise = body.pop('revise', [])
        withdraw = body.pop('withdraw', [])
        if (not isinstance(items, list) or not isinstance(revise, list) or not isinstance(withdraw, list)
                or any(not _integer(key) or key not in self.revisable for key in revise + withdraw)
                or set(withdraw).intersection(revise)):
            raise ValueError
        reading = ReferenceReading.model_validate(body)
        reading.mentions = self.mentions + reading.mentions
        kept = self.items
        if revise:
            def position(item):
                try:
                    return _anchor(self.inputs.raw_text, item if isinstance(item, dict) else {})
                except ValueError:
                    return None

            replaced = {self.revisable[key] for key in revise}
            if not replaced <= {position(item) for item in items if isinstance(item, dict) and item.get('targets')}:
                raise ValueError
            kept = [item for item in kept if position(item) not in replaced]
        combined = kept + items
        withdrawn = (self.withdrawn | set(withdraw)) - set(revise)
        result = _check(self.inputs, combined, reading, deviations, withdrawn)
        progress = result.reference_progress
        if final and not (progress['verified'] or result.source_mentions and reading.mentions):
            raise ValueError
        self.withdrawn = withdrawn
        self.checked.update(checked)
        progress['unchecked_units'] = sorted(self.units - self.checked)
        progress['complete'] = not (progress['unchecked_units'] or progress['issues'] or result.mention_issues)
        self.items = combined
        self.mentions = reading.mentions
        self.deviations = deviations
        self.revisable = {issue['start']: _span(issue) for issue in progress['issues']
                          if issue.get('start') in progress['revisable']}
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
            # 只记录逐处核验进展，不能把某处成立当作从章首到此处的连续覆盖。
            llm.budget.source_spans = self.inputs.authorized
            llm.budget.verified_batch = (0, result)
            return dict(result.reference_progress, mention_issues=result.mention_issues)
        return submit_references
