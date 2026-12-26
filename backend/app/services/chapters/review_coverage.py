"""综合核对分别报告原文范围和必要判断，沿用专项查漏契约。"""
from typing import Literal

from app.core.contracts.source_analysis import AnalysisInput, AnalysisResult, FactTarget, LocatedEvent
from app.services.story_facts.coverage import Selection, check_coverage

from .independent_relations import read_relations, same_relation_evidence
from .ownership_evidence import Finding, resolve_verified_views, same_ownership_scope
from .analysis_scope import covered, gaps
from .fact_coverage import fact_stage, source_units
from .fact_references import Anchor, fact_source, lost_participant, pending_judgment


class Reading(Anchor):
    """原文处理记录，独立于判断引用。"""
    state: Literal['checked', 'reused', 'no_additions', 'unprocessed', 'failed', 'truncated', 'review']
    reason: Literal['有意留白', '原文未交代', '无此事实', '缺证'] | None = None


def _findings(readings, units):
    findings, empty = [], []
    for row in readings:
        if row.reason and row.state not in ('checked', 'reused'):
            raise ValueError('仅已查证的原文可附判断理由')
        reason = row.reason or ('无新增' if row.state == 'no_additions' else None)
        if not reason:
            continue
        findings.append(dict(start=row.start, excerpt=row.excerpt, reason=reason))
        if reason != '缺证':
            for unit in units:
                if row.start <= unit['start'] and unit['start'] + len(unit['excerpt']) <= row.start + len(row.excerpt):
                    empty.append(dict(unit, reason='有意留白' if reason == '有意留白' else '无新增'))
    return findings, empty


def _scope(inputs):
    target = inputs.fact_target
    if target and target.identity_id:
        raise ValueError('对象专项不能作为正文范围')
    size = len(inputs.raw_text)
    left, right = (target.span.start, target.span.end) if target and target.span else (0, size)
    if not 0 <= left < right <= size or not all(0 <= a < b <= size for a, b in inputs.authorized):
        raise ValueError('原文范围无效')
    spans = [(max(left, a), min(right, b)) for a, b in inputs.authorized if left < b and a < right]
    if not spans:
        raise ValueError('没有获准正文')
    return sorted(spans)


def _deliveries(inputs, scope, progress):
    usable, pending = {}, {}
    waiting = [row for row in inputs.prior.get('fact_waits', []) if covered(row, scope)]
    expired = []
    for key in ('events', 'relations'):
        usable[key] = []
        pending[key] = [row for row in progress.get(key, []) if covered(row, scope)
                        and row not in inputs.prior.get(key, [])]
        for row in inputs.prior.get(key, []):
            if not covered(row, scope):
                continue
            if (row.get('needs_review') or lost_participant(row) or inputs.raw_text[row['start']:row['end']] != row['excerpt']
                    or not fact_source(inputs, row, action=row.get('action'))):
                expired.append(row)
            elif row.get('pending_review') or row.get('review_reason') or pending_judgment(row):
                waiting.append(row)
            else:
                usable[key].append(row)
    return usable, pending, waiting, expired


def retained_units(inputs, units):
    """只复用本次正文范围内仍可采用的原判断，与综合核对共用失效和待核过滤。"""
    if not units or not inputs.authorized:
        return []
    usable, _, _, _ = _deliveries(inputs, _scope(inputs), {})
    rows = usable['events'] + usable['relations']
    return [unit['start'] for unit in units
            if any(row['start'] < unit['start'] + len(unit['excerpt']) and unit['start'] < row['end']
                   for row in rows)]


def _review_ownership(inputs, usable, waiting, findings, scope):
    """正向读证只提出交付要求，必须在本章实读到同一有效关系才能满足。"""
    questions, limits, evidence = [], [], []
    # 同轮正反读证都对照原有章节，避免顺序改变漏交判断。
    originals = list(usable['relations'])
    for finding in findings:
        if finding.claim.code != 'owns':
            raise ValueError('请核对拥有关系')
        row, = read_relations(dict(relations=[finding.claim]), inputs, events=usable['events'])
        counter = [ref.locate(inputs.raw_text) for ref in finding.counter]
        if any(not covered(span, scope) or not fact_source(inputs, span) for span in counter):
            raise ValueError('归属反证不可用')
        evidence.append((row, dict(kind=finding.kind, counter=counter)))
        if row.get('period', {}).get('change') in ('ended', 'denied'):
            continue
        matches = [saved for saved in originals if same_relation_evidence(row, saved)
                   or (counter and same_ownership_scope(row, saved))]
        positive = finding.kind == '客观归属' and not finding.counter and not row.get('review_reason')
        if matches and not positive:
            for saved in matches:
                if saved in usable['relations']:
                    usable['relations'].remove(saved)
            need = '归属依据不成立'
        elif any(same_relation_evidence(row, saved) for saved in waiting):
            need = '暂缓未解决归属'
        elif positive and not matches:
            need = '补交拥有关系'
        elif not positive and finding.kind in ('待辨', '客观归属'):
            need = '核实真实归属'
        else:
            if not positive:
                limits.append(dict(start=row['start'], excerpt=row['excerpt'], reason=finding.reason,
                                   target=row['target'], restricted='拥有', kind=finding.kind))
            continue
        questions.append(dict(start=row['start'], excerpt=row['excerpt'], need=need, reason=finding.reason,
                              target=row['target'], specialist='剧情事实', restricted='拥有'))
    return questions, limits, evidence


def review_coverage(inputs: AnalysisInput, readings: list[Reading], *,
                    ownership: list[Finding] | None = None,
                    progress: AnalysisResult | None = None, stop: str | None = None):
    """从冻结的章节和实读记录查漏，不从候选数推算完成率。"""
    text = inputs.raw_text
    scope = _scope(inputs)
    # 按原文核对独立批次，保留真正的重复阅读和缺口诊断。
    readings = sorted(readings, key=lambda row: row.start)
    # 空白遮蔽保留全章坐标，但不把选段外的文字记为未读。
    masked = [' '] * len(text)
    units = []
    for start, end in scope:
        masked[start:end] = text[start:end]
        target = FactTarget(mode='selection', span=dict(start=start, end=end))
        units.extend(source_units(inputs.model_copy(update=dict(fact_target=target))))
    for row in readings:
        if not covered(row.locate(text), scope):
            raise ValueError('越出本次原文范围')
    body = check_coverage(''.join(masked), {'source': (0, len(text))},
                          [Selection('source', row.excerpt, row.start) for row in readings], {},
                          outcomes=[row.state for row in readings])
    usable, pending, waiting, expired = _deliveries(inputs, scope, progress.model_dump() if progress else {})
    # 人工决定属于已保存记录，不能混入严格的模型输出契约，也不能从回执中丢失。
    events = [LocatedEvent.model_validate({k: v for k, v in row.items() if k != 'judgments'})
              for row in usable['events']]
    findings, empty = _findings(readings, units)
    ownership_questions, limits, evidence = _review_ownership(inputs, usable, waiting, ownership or [], scope)
    findings.extend(limits)
    stage = fact_stage(inputs, units, events, usable['relations'], [], empty)
    resolve_verified_views(stage, usable['events'], usable['relations'], evidence)
    questions = [dict(start=a, excerpt=text[a:b], need='核实原文分类')
                 for a, b in gaps(text, inputs.classifications, scope)]
    questions.extend(stage['questions'])
    questions.extend(ownership_questions)
    if progress:
        for batch in progress.stages:
            for item in batch.get('questions', []):
                anchor = Anchor(start=item['start'], excerpt=item['excerpt'])
                if covered(anchor.locate(text), scope) and item not in questions:
                    questions.append(item)
    complete = (not questions and not body.body_errors and all(row.reason != '缺证' for row in readings)
                and not any(pending.values()) and stop is None and not waiting and not expired)
    return dict(stop=stop, waiting=waiting, expired=expired, progress=pending,
                questions=questions, findings=findings, body=body, usable=usable, scope=scope,
                complete=complete, chapter_complete=complete and scope == [(0, len(text))])


def reading_progress(units, submitted, empty):
    """实读进度按完整目标句定位，不能代替核实为空或要求系统自行复用。"""
    allowed = {(unit['start'], unit['excerpt']) for unit in units}
    seen = {item['start'] for item in empty}
    readings = []
    for item in submitted:
        row = Reading.model_validate(item)
        if ((row.start, row.excerpt) not in allowed or row.start in seen
                or row.reason or row.state in ('reused', 'no_additions')):
            raise ValueError('请按目标原句分别说明阅读进度')
        seen.add(row.start)
        readings.append(row.model_dump(exclude_none=True))
    return readings


def _readings(inputs, stages, result):
    """已有核验反馈优先于交付推断。暂缓采用的独立批次也保留阅读进度。"""
    empty = {row['start']: row['reason'] for stage in stages for row in stage.get('no_additions', [])}
    observed = {row['start']: row for stage in stages for row in stage.get('readings', [])}
    for unit in source_units(inputs):
        start = unit['start']
        end = start + len(unit['excerpt'])
        if start in observed:
            yield Reading.model_validate(observed[start])
        elif start in empty:
            if empty[start] == '有意留白':
                yield Reading(**unit, state='checked', reason=empty[start])
            else:
                yield Reading(**unit, state='no_additions')
        else:
            state = 'reused' if any(start in stage.get('retained_units', []) for stage in stages) else 'unprocessed'
            for stage in stages:
                rows = stage.get('verified', result)
                if any(row['start'] < end and row['end'] > start
                       for key in ('events', 'relations', 'fact_waits') for row in rows.get(key, [])):
                    state = 'checked'
                    break
            yield Reading(**unit, state=state)


def record_coverage(snapshot, current, result):
    """按实交范围分别报告正文与采用后的事实。对象专项不推算整段进度。"""
    from .reference_reading import reading_identities

    inputs = AnalysisInput.model_validate(snapshot)
    if not inputs.authorized or (inputs.fact_target and inputs.fact_target.identity_id):
        return
    inputs.identities = reading_identities(inputs)
    inputs.prior.update({key: current.get(key, []) for key in ('events', 'relations', 'fact_waits')})
    stages = result['stages']
    readings = list(_readings(inputs, stages, result))
    findings = [Finding.model_validate(item) for stage in stages for item in stage.pop('review_findings', [])]
    try:
        report = review_coverage(inputs, readings, ownership=findings, stop=result.get('correction_stop'))
    except ValueError:
        # 独立依据在正式合并后可能已无法定位，不能阻断其他成果交付。
        report = review_coverage(inputs, [Reading(start=r.start, excerpt=r.excerpt, state='review')
                                          for r in readings], stop='合并后的依据待核对')
    body = report['body']
    for stage in stages:
        for question in stage.get('questions', []):
            if question not in report['questions']:
                report['questions'].append(question)
    complete = report['complete'] and result['goal']['complete'] and not report['questions']
    result['coverage'] = dict(body=dict(outcomes=body.outcomes, checked=body.checked, errors=body.body_errors),
                              scope=report['scope'], questions=report['questions'], findings=report['findings'],
                              stop=report['stop'], complete=complete, chapter_complete=complete and report['chapter_complete'])
    result['goal']['complete'] = complete
