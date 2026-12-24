"""只在取回旧内容时隔离不兼容判断，不改写归档。"""
from pydantic import ValidationError

from app.core.contracts.chapter_relations import RelationClaim
from app.core.contracts.source_analysis import LocatedEvent
from app.core.story_relations import relations


def recover_facts(state, text, decisions):
    """未分层的真假标记、无身份依据的姓名端点不能继承确认。保留出处供重新分析。"""
    if not state or not (state.get('events') or state.get('relations')):
        return state, decisions
    people = {p['id'] for p in [*state.get('identities', []),
                                *(state.get('identity_reading') or {}).get('identities', [])]}
    catalog = relations()

    def compatible(row, kind):
        try:
            if kind == 'chapter_relation':
                claim = RelationClaim.model_validate(row, extra='ignore')
                return (claim.code in catalog and 'end' in row and (
                    row.get('needs_review') or {claim.source, claim.target} <= people))
            event = LocatedEvent.model_validate(row, extra='ignore')
            return (event.is_fact == (event.nature == '实际发生' and event.layer == '现实')
                    and all(p.get('identity_id') and (p['identity_id'] in people
                            or p.get('needs_review') or row.get('needs_review')) for p in row.get('participants', [])))
        except ValidationError:
            return False

    result = dict(state)
    waits = list(state.get('fact_waits', []))
    for key, kind, need in (('events', 'chapter_event', '行动'), ('relations', 'chapter_relation', '关系')):
        kept = []
        for row in state.get(key, []):
            if compatible(row, kind):
                kept.append(row)
                continue
            start = row.get('start')
            quote = row.get('excerpt')
            if not isinstance(start, int) or start < 0 or not isinstance(quote, str) or not quote or not text.startswith(quote, start):
                start, quote = 0, text
            anchor = dict(start=start, end=start + len(quote), excerpt=quote)
            wait = dict(anchor, anchor=anchor, need=need, status='待核对', reason='旧版判断需重新核对')
            if wait not in waits:
                waits.append(wait)
        if len(kept) != len(state.get(key, [])):
            result[key] = kept
            result['fact_waits'] = waits
            decisions = [d for d in decisions if d.get('kind') != kind or (
                d.get('evidence') and all(compatible(item, kind) for item in d['evidence']))]
    if result != state:
        from app.services.chapters.source_lookup import summarize
        result = summarize(result, text)
    return result, decisions
