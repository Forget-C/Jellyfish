"""按物件对照专项关系、关联事件和独立读证，仅列出当前依据不能推出的结论。"""
from app.core.contracts.chapter_relations import RelationClaim
from app.services.chapters.fact_references import Anchor, fact_source
from app.services.chapters.independent_relations import read_relations, same_relation_evidence
from app.services.chapters.ownership_evidence import Finding, same_ownership_scope


def _roles(inputs, row, events):
    """两端位置已经 read_relations 校验，保留事件索引供回查。"""
    for link in row.get('event_links', []):
        span = Anchor(start=link['start'], excerpt=link['excerpt']).locate(inputs.raw_text)
        if not fact_source(inputs, span):
            raise ValueError('请核对关联事件出处')
        for index, event in enumerate(events):
            if not event.get('needs_review') and all(event[k] == link[k] for k in ('start', 'excerpt', 'action')):
                for person in event['participants']:
                    if person['start'] == link['source_start']:
                        yield index, person['role']


def review_item(inputs, item, relations, events, findings: list[Finding]):
    """按上游索引返回核对结果。独立读证只解释对应判断，不能解除待采用状态。"""
    evidence = []
    for finding in findings:
        claim = finding.claim
        if claim.code == 'owns' and (claim.source if claim.reverse else claim.target) == item:
            if any(not fact_source(inputs, anchor.locate(inputs.raw_text)) for anchor in finding.counter):
                raise ValueError('反证不可用')
            checked, = read_relations(dict(relations=[finding.claim]), inputs, events=events)
            evidence.append((checked, finding))
    report = {}
    for index, relation in enumerate(relations):
        if (relation['target'] != item or relation.get('needs_review')
                or relation['code'] not in ('owns', 'keeps', 'holds', 'uses')):
            continue
        claim = RelationClaim.model_validate(relation, extra='ignore')
        row, = read_relations(dict(relations=[claim]), inputs, events=events)
        matches = [f for checked, f in evidence if same_relation_evidence(row, checked)]
        basis = matches[0] if len(matches) == 1 else None
        basis = next((f for checked, f in evidence if f.counter and same_ownership_scope(row, checked)), basis)
        roles = list(_roles(inputs, row, events))
        limits = []
        if (not basis or basis.kind != '客观归属' or basis.counter or row.get('review_reason')
                or row.get('period', {}).get('change') in ('ended', 'denied')):
            limits.append('拥有')
        if not roles or any(role in ('仅关联', '仅被谈论') for _, role in roles):
            limits.append('在场')
        reason = basis.reason if basis else '缺少唯一对应的依据' if row['code'] == 'owns' else row['forward']
        report[index] = dict(events=roles, relation=claim.model_dump(exclude_none=True), reason=reason,
                             ownership='未证实' if '拥有' in limits else '有依据',
                             insufficient_for=[*limits, '知情'])
    return report
