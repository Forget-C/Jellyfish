"""按物件独立回读。不向复核请求泄露首判或让复核者直接写入关系。"""
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.core.contracts.chapter_relations import RelationClaim
from app.services.chapters.fact_references import Anchor, fact_source
from app.services.chapters.independent_relations import mark_ownership_conflicts, mistaken_ownership, read_relations, same_relation_evidence


class Finding(BaseModel):
    """claim 标出判断所指的双方、原句、适用范围和时间，kind 区分原句实际能证明什么。"""
    model_config = ConfigDict(extra='forbid', strict=True)
    claim: RelationClaim
    kind: Literal['客观归属', '转交', '持有', '代管', '自称', '转述', '相信', '误认', '待辨']
    reason: str = Field(pattern=r'\S')
    counter: list[Anchor]
    owner_anchor: Anchor | None = None


class Findings(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    findings: list[Finding]


def _canonical(row):
    return dict(row, basis=row.get('basis', 'story'))


def same_ownership_scope(left, right):
    """反证按双方、时间和限定比较。无明确时段时只关联同一句的判断。"""
    if any(left.get(key) != right.get(key) for key in ('code', 'source', 'target', 'scope', 'restriction', 'period')):
        return False
    return (left.get('on_date') is not None
            or (left['start'], left['end']) == (right['start'], right['end']))


def _verified_view(related, claim, events):
    """交接和另句误认可排除同一物主。仅分开已核实且明确指回该交接的认知。"""
    views = [f for f in related if f.kind == '误认']
    if len(views) != 1 or claim.period or claim.restriction:
        return None
    view, = views
    if (view.claim.period or view.claim.restriction or view.claim.scope != claim.scope
            or view.counter != [Anchor(start=claim.start, excerpt=claim.excerpt)]
            or view.claim.target != claim.target):
        return None
    for event, mistaken, item in mistaken_ownership(e.model_dump() for e in events):
        if mistaken != view.claim.source or item != claim.target:
            continue
        if (not event.get('restriction')
                and not event['cognition'].get('when') and event['cognition']['scope'] == claim.scope
                and event['start'] == view.claim.start and event['excerpt'] == view.claim.excerpt):
            return view
    return None


def review_missing_transfer_participant(result, risk, reply):
    """只在同一已核交接的独立物主与经手者不同，且仅收到另句误认时补查。"""
    try:
        review = Findings.model_validate_json(reply)
        if len(review.findings) != 2 or len(result.stages[0].get('validated_transfers', [])) != 1:
            return None
        support, = [f for f in review.findings if f.kind == '客观归属' and f.owner_anchor and not f.counter]
        claim = support.claim
        if (claim.source == risk['source'] or claim.target != risk['target'] or claim.start != risk['start']
                or claim.excerpt != risk['excerpt'] or claim.start not in result.stages[0]['validated_transfers']):
            return None
        view = _verified_view(review.findings, claim, result.events)
        if not view or view.claim.source != risk['source']:
            return None
        return review
    except ValueError:
        return None


def supplement_review(review, reply):
    """补交只允许新增一条同物判读，不替换或删除首轮反证。"""
    try:
        extra, = Findings.model_validate_json(reply).findings
        if extra.claim.target == review.findings[0].claim.target and extra not in review.findings:
            review.findings.append(extra)
    except ValueError:
        pass
    return review.model_dump_json(exclude_none=True)


def restore_owner(batches, reply):
    """仅替换本批同一事件中被明确否定的单一候选。补交后重跑全部核验。"""
    result = batches.result
    try:
        findings = Findings.model_validate_json(reply).findings
        positives = [f for f in findings if f.owner_anchor]
        for support in positives:
            if support.kind != '客观归属' or support.counter:
                continue
            claim = support.claim
            if claim.code != 'owns' or claim.reverse or claim.basis not in (None, 'story'):
                continue
            if claim.period and claim.period.change in ('denied', 'ended'):
                continue
            related = [f for f in findings if f.claim.target == claim.target]
            if len(related) == 3 and (view := _verified_view(related, claim, result.events)):
                if any(f.kind == '转交' and not f.counter and f.claim.source == view.claim.source for f in related):
                    related.remove(view)
            if len(related) != 2:
                continue
            rejection, = [f for f in related if f is not support]
            if rejection.kind not in ('转交', '持有', '代管', '误认') or rejection.claim.source == claim.source:
                continue
            ref, = claim.event_links or []
            previous, = rejection.claim.event_links or []
            if (ref.model_copy(update={'source_start': previous.source_start}) != previous
                    or claim.model_copy(update={'source': rejection.claim.source,
                                                'event_links': [previous]}) != rejection.claim):
                continue
            body = batches.body
            index, = [i for i, row in enumerate(body['relations'])
                      if RelationClaim.model_validate(row) == rejection.claim]
            if sum(row['code'] == 'owns' and row['target'] == claim.target
                   for row in result.relations) != 1:
                continue
            event, = [e for e in body.get('events', []) if (e['start'], e['excerpt'], e['action'])
                      == (ref.start, ref.excerpt, ref.action)]
            anchor = support.owner_anchor
            if anchor.start != ref.source_start or event['layer'] != '现实' or event['nature'] != '实际发生':
                continue
            person = dict(anchor.model_dump(), identity_id=claim.source, role='仅关联')
            events = body['events']
            if person not in event['participants']:
                events = [dict(e, participants=[*e['participants'], person]) if e is event else e for e in events]
            relations = list(body['relations'])
            relations[index] = claim.model_dump(exclude_none=True)
            candidate = batches.verify_replacement(events, relations)
            review_candidates(batches.inputs, candidate, reply)
            if any(row['code'] == 'owns' and row['target'] == claim.target and row['source'] == claim.source
                   and not row.get('pending_review') for row in candidate.relations):
                candidate.stages[0]['withdrawn_ownership'] = [rejection.claim.model_dump(exclude_none=True)]
                return candidate
    except (ValueError, KeyError):
        pass
    review_candidates(batches.inputs, result, reply)
    return result


def _with_counters(row, detail, evidence):
    counters = []
    for claim, basis in evidence:
        if same_ownership_scope(row, claim):
            for span in basis['counter']:
                if span not in counters:
                    counters.append(span)
    if not counters:
        return detail
    if detail['kind'] == '客观归属':
        return dict(kind='待辨', reason='同一归属仍有反证，需核对适用范围', counter=counters)
    return dict(detail, counter=counters)


def resolve_verified_views(stage, events, relations, evidence):
    """只收起反证明确指回唯一已采用归属的误认疑问，不改写认知、关系或人工决定。"""
    for event, mistaken, item in mistaken_ownership(events):
        view = event['cognition']
        question = dict(start=view['start'], excerpt=view['excerpt'], need='核实真实归属')
        if question not in stage['questions'] or view.get('when') or event.get('restriction'):
            continue
        owners = [row for row in relations if row['code'] == 'owns' and row['target'] == item]
        if len(owners) != 1:
            continue
        owner, = owners
        if (owner['source'] == mistaken or owner['scope'] != view['scope'] or any(owner.get(key) for key in
                ('decision', 'period', 'restriction', 'qualifiers', 'pending_review', 'needs_review', 'review_reason'))):
            continue
        proof = {key: owner[key] for key in ('start', 'end', 'excerpt')}
        related = [(claim, detail) for claim, detail in evidence if claim['target'] == item]
        if len(related) == 3:
            related = [(row, detail) for row, detail in related
                       if not (detail['kind'] == '转交' and not detail['counter'] and row['source'] == mistaken
                               and row['scope'] == owner['scope'] and row['start'] == owner['start']
                               and row['end'] == owner['end'] and not row.get('period') and not row.get('restriction'))]
        if len(related) != 2:
            continue
        if not any(detail['kind'] == '客观归属' and not detail['counter'] and same_relation_evidence(claim, owner)
                   for claim, detail in related):
            continue
        if any(detail['kind'] == '误认' and detail['counter'] == [proof] and claim['source'] == mistaken
               and claim['scope'] == view['scope'] and not claim.get('period') and not claim.get('restriction')
               and claim['start'] == event['start'] and claim['end'] == event['end'] for claim, detail in related):
            stage['questions'].remove(question)


def review_candidates(inputs, result, reply):
    """只有独立定位的同一判断有直接支持且无反证时才能解除暂缓。"""
    stage = result.stages[0]
    evidence = []
    try:
        findings = Findings.model_validate_json(reply).findings
        for finding in findings:
            claim = finding.claim
            if claim.code != 'owns':
                raise ValueError('复核仅接受归属')
            row, = read_relations(dict(relations=[claim]), inputs,
                                  events=[event.model_dump() for event in result.events])
            counter = [anchor.locate(inputs.raw_text) for anchor in finding.counter]
            if not all(fact_source(inputs, span) for span in counter):
                raise ValueError('反证不可用')
            evidence.append((row, dict(kind=finding.kind, reason=finding.reason, counter=counter)))
    except ValueError:
        # 不能跳过无法定位的反证后仅凭其余支持放行。
        evidence.clear()
    if evidence:
        stage['review_findings'] = [finding.model_dump(exclude_none=True) for finding in findings]
    # 逐条定位保留独立证据，合并检查互斥。复核中的新判断不能直接写入章节。
    objective = [claim for claim, basis in evidence if basis['kind'] == '客观归属']
    mark_ownership_conflicts([*result.relations, *objective])
    reviews = []
    for index, row in enumerate(result.relations):
        if row['code'] != 'owns' or row.get('review_reason'):
            continue
        matches = [basis for claim, basis in evidence if _canonical(claim) == _canonical(row)]
        detail = matches[0] if len(matches) == 1 else dict(kind='待辨', reason='缺少唯一对应的归属依据')
        # 新增合读出处不能让同一判断绕过后文反证。正向支持仍须逐项精确匹配。
        detail = _with_counters(row, detail, evidence)
        adopted = detail['kind'] == '客观归属' and not detail.get('counter')
        if adopted:
            row.pop('pending_review')
        else:
            stage['questions'].append(dict(start=row['start'], excerpt=row['excerpt'], need='核实真实归属'))
        reviews.append(dict(index=index, **detail, adopted=adopted))
    # 与正式合并一样，同一判断和出处只计一次。保留原记录的人工决定和失效标记。
    prior = inputs.prior.get('relations', [])
    additions = [row for row in result.relations if not any(same_relation_evidence(old, row) for old in prior)]
    resolve_verified_views(stage, (event.model_dump() for event in result.events), [*prior, *additions], evidence)
    stage['ownership_reviews'] = reviews
    stage['semantic_checked'] = bool(reviews) and all(r['kind'] != '待辨' for r in reviews)
    stage['pending_review'] = [i for i, row in enumerate(result.relations) if row.get('pending_review')]
    stage['complete'] = not (stage['questions'] or stage['pending_review'] or result.fact_waits)


def ownership_gaps(result, budget, first_seen):
    """按现有误认疑问定位物件。独立复核后仅保留仍未解除的疑问，不重开同一次复核。"""
    stage = result.stages[0]
    stage.pop('ownership_gaps', None)
    events = (event.model_dump() for event in result.events if event.cognition)
    for event, mistaken, item in mistaken_ownership(events):
        view = event['cognition']
        question = dict(start=view['start'], excerpt=view['excerpt'], need='核实真实归属')
        if question not in stage['questions']:
            continue
        report = budget.report()
        remaining = {key: report[key]['remaining'] for key in ('task', 'operation')}
        first = first_seen.setdefault((view['start'], item), report['task']['used']['requests'])
        pending = 'ownership_reviews' not in stage and any(
            row['code'] == 'owns' and row['target'] == item and not row.get('review_reason')
            for row in result.relations)
        available = all(row[key] > 0 for row in remaining.values() for key in ('requests', 'input', 'output', 'seconds'))
        reason = 'missing_linked_counterevidence'
        if pending:
            reason = 'independent_review_pending' if available else 'review_budget_exhausted'
        stage.setdefault('ownership_gaps', []).append(dict(
            question, span=[view['start'], view['end']], basis=view['basis'], item=item, mistaken_owner=mistaken,
            first_request=first, remaining=remaining, stalled=bool(result.correction_stop), reason=reason,
            actions=['ownership_review'] if pending and available else []))
