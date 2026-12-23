"""事件专项的身份前提核对。"""
from dataclasses import dataclass, field

from app.core.contracts.source_analysis import AnalysisInput, LocatedEvent
from app.services.chapters.ownership_review import needs_review
from app.services.chapters.analysis_scope import covered
from app.services.chapters.event_review import EventReview, RelationIssue, adopt_links


@dataclass
class DependencyReport:
    """以本次原文中的事件顺序标识判断，只有 ready 供下游使用。"""
    references: list[dict]
    relation_issues: list[RelationIssue]
    ready: dict[int, LocatedEvent] = field(default_factory=dict)
    blockers: dict[int, list[str]] = field(default_factory=dict)
    questions: list[str] = field(default_factory=list)
    bindings: dict[int, dict[str, str]] = field(default_factory=dict)


def review_dependencies(basis: AnalysisInput, candidate: dict | EventReview, *, positions=None, gaps=None) -> DependencyReport:
    """保留未决指代的定位和依据，暂缓依赖具体人选的整个动作。"""
    # 保留原短编号顺序用于解析，待核对项不能进入下游绑定。
    spans = basis.authorized or [[0, len(basis.raw_text)]]

    def located(row):
        return (0 <= row['start'] < row['end'] <= len(basis.raw_text) and covered(row, spans)
                and basis.raw_text[row['start']:row['end']] == row['excerpt'])

    frozen = basis.model_copy(deep=True)
    for identity in frozen.identities:
        if not located(identity):
            raise ValueError('身份出处无效或超出本次范围')
        identity.pop("needs_review", None)
    submitted = candidate if isinstance(candidate, EventReview) else EventReview(frozen, candidate)
    review = submitted.report()
    if not review.verified:
        raise ValueError(review.blocked)
    report = DependencyReport(review.verified.references, review.issues)
    for row in frozen.identities:
        for ref in row.get("references", []):
            if ref.get("origin", "人工决定") == "人工决定" and not ref.get("needs_review"):
                report.references.append(dict({"targets": [row["id"]], "certainty": "已确定"}, **ref))
    for ref in report.references:
        if not located(ref) or not all(located(citation) for citation in ref.get('evidence', [])):
            raise ValueError('指代或依据不在本次有效范围内')
    gaps = gaps or {}
    if any(i not in range(len(submitted.events)) for indices in gaps.values() for i in indices):
        raise ValueError('必要依据未对应本次事件')
    report.questions = [reason for reason, affected in gaps.items() if not affected]
    valid = {row['id'] for row in basis.identities if not row.get('needs_review')}
    valid.update(m.identity_id for m in review.verified.mentions if not m.question and not m.target and not m.clues)
    required = set()
    rejected = {issue.position for issue in review.issues}
    for index, (key, event) in enumerate(zip(submitted.links, review.verified.events, strict=True)):
        blockers = [reason for reason, affected in gaps.items() if index in affected]
        bindings = {}
        optional = {}
        for person in submitted.base.events[index].participants:
            if person.role == '仅被谈论' and person not in event.participants:
                continue
            reasons = optional.setdefault(person.ref, []) if person.ref and person.role == '仅被谈论' else blockers
            name = person.name
            start = (positions or {}).get((index, name))
            if start is None and event.excerpt.count(name) != 1:
                reasons.append(f"{name}：须明确出处")
                continue
            if start is None:
                start = event.start + event.excerpt.index(name)
            matches = [ref for ref in report.references if ref['excerpt'] == name
                       and ref["start"] == start and event.start <= ref['start'] and ref['end'] <= event.end]
            if not matches:
                matches = [dict(targets=[row['id']], certainty='已确定') for row in basis.identities
                           for anchor in [row, *row.get('aliases', [])]
                           if not anchor.get('needs_review') and located(anchor) and anchor['excerpt'] == name
                           and anchor['start'] == start and event.start <= start and anchor['end'] <= event.end]
                matches.extend(dict(targets=[m.identity_id], certainty="已确定") for m in review.verified.mentions
                               if m.excerpt == name and m.start == start and event.start <= start and m.end <= event.end)
            if len(matches) != 1:
                reasons.append(f'{name}：身份缺失或同名冲突')
                continue
            ref = matches[0]
            required.add(start)
            if ref['certainty'] != '已确定':
                reasons.append(f"{name}：{ref['certainty']}")
            elif len(ref['targets']) != 1 or ref['targets'][0] not in valid:
                reasons.append(f'{name}：身份待核对')
            else:
                bindings[person.ref or name] = ref['targets'][0]
        if blockers:
            report.blockers[index] = blockers
        else:
            # 保留原提交中的关系序号，包括先前已被剔除的问题项。
            links = iter(event.relations)
            accepted = {}
            for k, raw in enumerate(submitted.links[key]):
                position = (*key, k)
                if position in rejected:
                    continue
                link = next(links, None)
                if link is None:
                    break
                missing = {side: optional[ref][0] for side, ref in
                           [('subject', link.subject), ('target', link.target)] if optional.get(ref)}
                if missing:
                    report.relation_issues.append(RelationIssue(position, raw, missing, (event.start, event.end)))
                elif bindings[link.subject] == bindings[link.target]:
                    report.relation_issues.append(RelationIssue(
                        position, raw, {'target': '同一身份'}, (event.start, event.end)))
                elif needs_review(submitted.base.events, index, link, submitted.reviews):
                    report.relation_issues.append(RelationIssue(
                        position, raw, {'ownership': '相关认知待复核'}, (event.start, event.end)))
                else:
                    accepted[k] = link
            event.relations = []
            adopt_links(event, submitted.links[key], accepted, *key, report.relation_issues, bindings)
            linked = {ref for link in accepted.values() for ref in (link.subject, link.target)}
            event.participants = [p for p in event.participants if p.ref not in optional or p.ref in linked]
            bindings = {ref: target for ref, target in bindings.items() if ref not in optional or ref in linked}
            report.ready[index] = event
            if bindings:
                report.bindings[index] = bindings
    report.questions.extend(f"{r['excerpt']}[{r['start']},{r['end']})：{r['certainty']}"
                            for r in report.references if r["certainty"] != "已确定" and r["start"] not in required)
    return report
