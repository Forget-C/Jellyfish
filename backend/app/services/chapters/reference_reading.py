"""指代只读取当前有效身份。保持原文坐标，不产生上游身份或剧情事件。"""
from app.services.chapters.reference_candidates import ReferenceSubmissions
from app.services.chapters.analysis_scope import covered
from app.services.chapters.identity_reading import readable, reading_agent
from app.services.directing.errors import DirectingOutputError
from app.services.story_facts.source_units import source_units


def previous_references(data):
    """快照同时绑定自动清单和原有逐处决定，重读时识别依据变化。"""
    reading = data.get('identity_reading', {})
    participants = [dict(start=row['start'], end=row['end'], excerpt=row['excerpt'],
                         name=person['name'], role=person['role'])
                    for row in data.get('events', []) if not row.get('needs_review') and row.get('is_fact')
                    for person in row.get('participants', [])]
    overrides = [dict(owner=key, roles=group['roles']) for key, group in data.get('story_roles', {}).items()]
    prior = dict(identity_reading=reading.get('identities', []), participants=participants,
                 counterevidence=[row for row in reading.get('comparisons', []) if row['status'] == '反证'],
                 source_mentions=data.get("source_mentions", []), references=data.get('references', []))
    if overrides:
        prior['story_roles'] = overrides
    return prior


def reading_identities(inputs):
    """指代与下游专项共享有效身份和人工角色，始终按本章编号区分。"""
    text = inputs.raw_text

    def valid(row):
        return (not row.get('needs_review') and covered(row, inputs.authorized)
                and text[row['start']:row['end']] == row['excerpt'])

    candidates = list(inputs.identities)
    manual_ids = {row['id'] for row in candidates}
    for item in inputs.prior.get('identity_reading', []):
        if (item['id'] not in manual_ids and valid(item)
                and all(map(valid, item.get('evidence', [])))):
            # 只提供身份及称谓的定位资料，避免携带其他专项的嵌套内容。
            candidate = {key: item[key] for key in ('id', 'name', 'start', 'end', 'excerpt', 'reason', 'attributes', 'evidence')}
            candidates.append(dict(candidate, aliases=list(filter(valid, item.get('aliases', [])))))
    ids = {row['id'] for row in candidates}
    if not ids or len(ids) != len(candidates):
        raise DirectingOutputError('请先核对指代所需的故事身份')
    # 人工角色优先，仅传获准且出处有效的阶段，不携带制作资料。
    roles = {row['id']: row.get('roles', []) for row in inputs.prior.get('identity_reading', [])}
    roles.update({group['owner']: group['roles'] for group in inputs.prior.get('story_roles', [])})
    for candidate in candidates:
        if stages := roles.get(candidate['id']):
            candidate['roles'] = list(filter(valid, stages))
    return candidates


def read_references(llm, inputs):
    inputs = readable(inputs)
    text = inputs.raw_text

    def valid(row):
        return (not row.get('needs_review') and covered(row, inputs.authorized)
                and text[row['start']:row['end']] == row['excerpt'])

    inputs.identities = candidates = reading_identities(inputs)
    ids = {row['id'] for row in candidates}
    previous = inputs.prior.get('references', [])
    reliable = [{k: v for k, v in r.items() if k != 'withdrawn_evidence'} for r in previous if valid(r) and all(map(valid, r.get('evidence', [])))
                and r['certainty'] == '已确定' and set(r['targets']) <= ids]
    units = [dict(unit=i, text=text[a:b]) for i, (a, b) in enumerate(source_units(text).values(), 1)
             if text[a:b].strip()]
    submissions = ReferenceSubmissions(inputs)
    _, _, ask = reading_agent(llm, inputs, 'reference-reading', submissions=submissions)
    from app.output_tracing import reference_input
    reference_input(len(reliable))
    reply = ask(dict(units=units, identities=candidates, explanations=inputs.explanations, references=reliable, suggestion=inputs.suggestion,
                     participants=list(filter(valid, inputs.prior.get('participants', []))),
                      counterevidence=list(filter(valid, inputs.prior.get('counterevidence', [])))))
    try:
        return submissions.submit(reply, final=True)
    except ValueError as error:
        raise DirectingOutputError('请核对指代位置、目标与依据') from error


def script_references(data, text):
    """剧本只带可定位的缺口，保留有效旧判和未查单元的原稿范围，不造占位指代。"""
    prior = previous_references(data)
    for key in ('events', 'relations', 'fact_waits'):
        prior[key] = data.get(key, [])
    progress = data.get('reference_progress') or {}
    units = dict(enumerate(source_units(text).values(), 1))
    gaps = [row for row in progress.get('issues', []) if 'start' in row and 'end' in row
            and text[row['start']:row['end']] == row.get('excerpt')]
    for issue in data.get('mention_issues', []):
        if span := units.get(issue['unit']):
            a, b = span
            quote = issue['excerpt']
            if quote and text.count(quote, a, b) == 1:
                a = text.index(quote, a, b)
                b = a + len(quote)
            gaps.append(dict(start=a, end=b, excerpt=text[a:b], issue=issue['issue']))
    if gaps:
        prior['reference_gaps'] = gaps
    if unchecked := progress.get('unchecked_units'):
        prior['unchecked_units'] = [dict(start=a, end=b) for i, (a, b) in units.items() if i in unchecked]
    return prior
