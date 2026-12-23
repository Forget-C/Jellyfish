"""独立提及不进入制作侧已经确定的身份索引。"""
from app.schemas.source_explanations import PRONOUNS
from app.services.story_facts.citations import check_citations
from app.services.story_facts.coverage import Selection
from app.services.story_facts.source_units import source_units


def locate_mentions(text, ranges, mentions, ids, previous=()):
    """逐处核对候选依据。候选失效不抹掉表达，重复分析只更新实际返回的位置。"""
    units = dict(enumerate(source_units(text), 1))
    items = [item for item in mentions if item.excerpt not in PRONOUNS]
    quotes = [quote for item in items for quote in [
        item, *(c.evidence for c in item.candidates), *(item.question.counterevidence if item.question else [])]]
    selections = [Selection(units.get(q.unit, ''), q.excerpt, occurrence=q.occurrence) for q in quotes]
    checked = check_citations(text, {'quotes': selections}, readable=ranges)
    positions = iter(checked.parts['quotes'])
    rows = {(r['start'], r['end']): r for r in previous}
    issues = []

    def position(quote):
        span = next(positions)
        if isinstance(span, str):
            issues.append(dict(unit=quote.unit, excerpt=quote.excerpt, issue=span))
            return None
        return dict(start=span[0], end=span[1], excerpt=quote.excerpt)

    for item in items:
        location = position(item)
        candidates = []
        for candidate in item.candidates:
            evidence = position(candidate.evidence)
            if candidate.target not in ids:
                issues.append(dict(unit=item.unit, excerpt=item.excerpt, issue='unknown_identity'))
            elif evidence:
                candidates.append(dict(candidate.model_dump(), evidence=evidence))
        if item.question:
            counter = [position(q) for q in item.question.counterevidence]
            if location:
                location['question'] = dict(item.question.model_dump(), counterevidence=[q for q in counter if q])
                if not all(counter):
                    location['needs_review'] = True
        if location:
            key = location['start'], location['end']
            if item.question or not rows.get(key, {}).get('question'):
                prior = rows.get(key, {})
                if not candidates or len(candidates) != len(item.candidates):
                    # 不完整提交不能撤回已核验候选，独立的新依据仍可追加。
                    submitted = {c['target'] for c in candidates}
                    candidates.extend(c for c in prior.get('candidates', []) if c['target'] not in submitted)
                updated = dict(location, kind=item.kind, candidates=candidates)
                if prior.get('review') and updated == {k: v for k, v in prior.items() if k != 'review'}:
                    updated['review'] = prior['review']
                rows[key] = updated
    return [rows[key] for key in sorted(rows)], issues
