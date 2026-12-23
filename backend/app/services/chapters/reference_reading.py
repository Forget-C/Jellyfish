"""指代只读取当前有效身份。保持原文坐标，不产生上游身份或剧情事件。"""
from app.core.contracts.source_analysis import AnalysisResult, Passage, ReferenceReading
from app.services.chapters.analysis import locate_references
from app.services.chapters.analysis_scope import covered
from app.services.chapters.identity_reading import readable, reading_agent
from app.services.chapters.source_mentions import locate_mentions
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
    return dict(story_roles=overrides, identity_reading=reading.get('identities', []), participants=participants,
                counterevidence=[row for row in reading.get('comparisons', []) if row['status'] == '反证'],
                source_mentions=data.get("source_mentions", []), references=data.get('references', []))


def read_references(llm, inputs):
    inputs = readable(inputs)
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
    inputs.identities = candidates
    previous = inputs.prior.get('references', [])
    reliable = [r for r in previous if valid(r) and all(map(valid, r.get('evidence', [])))
                and r['certainty'] == '已确定' and set(r['targets']) <= ids]
    units = [dict(unit=i, text=text[a:b]) for i, (a, b) in enumerate(source_units(text).values(), 1)
             if text[a:b].strip()]
    _, _, ask = reading_agent(llm, inputs, 'reference-reading')
    reply = ask(dict(units=units, identities=candidates, explanations=inputs.explanations, references=reliable,
                     participants=list(filter(valid, inputs.prior.get('participants', []))),
                     counterevidence=list(filter(valid, inputs.prior.get('counterevidence', [])))))
    try:
        reading = ReferenceReading.model_validate_json(reply)
        if any(not r.occurrence and text.find(r.excerpt) != text.rfind(r.excerpt) for r in reading.references):
            raise ValueError('重复表达需标明出现次序')
        passage = Passage(category='剧情正文', excerpt=text, references=reading.references)
        refs = locate_references([(passage, 0)], [], inputs, 0, len(text))
        for row in refs:
            if set(row.get('candidates', [])) - ids:
                raise ValueError('未知指代的候选必须来自已提供的身份')
            if row['concealed']:
                support, restriction = row['evidence'][:-1], row['evidence'][-1]
                if restriction in support or not any(
                        (e['start'], e['end']) != (row['start'], row['end']) for e in support):
                    raise ValueError('揭示限制不能代替身份依据')
                restriction['purpose'] = '暂不揭示'
            bind_role(row, roles, valid)
        mentions, issues = locate_mentions(text, inputs.authorized, reading.mentions, ids,
                                           inputs.prior.get('source_mentions', []))
        if not (refs or reading.mentions) or not all(valid(r) and all(map(valid, r['evidence'])) for r in refs):
            raise ValueError('没有可用的指代位置')
    except ValueError as error:
        raise DirectingOutputError('请核对指代位置、目标与依据') from error
    # 同处疑问优先于本次自动指向，不能通过缩短摘录绕过。保留旧判断供核对。
    questions = [item for item in mentions if item.get('question')]

    def questioned(row):
        return any(item['start'] < row['end'] and item['end'] > row['start'] for item in questions)

    kept = {(r['start'], r['end']): dict(r, needs_review=True) if questioned(r) else r for r in previous}
    for row in refs:
        if questioned(row):
            continue
        key = row['start'], row['end']
        old = kept.get(key)
        if old and not old.get('needs_review') and old['certainty'] == '已确定' and row['certainty'] != '已确定':
            continue
        kept[key] = row
    return AnalysisResult(classifications=[], source_mentions=mentions, mention_issues=issues,
                          references=[kept[key] for key in sorted(kept)])


def bind_role(row, roles, valid):
    """阶段必须有独立的归属与出处，错引只撤回阶段，保留成立的身份。"""
    requested = row.pop('role_id', None)
    if row['certainty'] != '已确定' or len(row['targets']) != 1:
        return
    stages = roles.get(row['targets'][0])
    if not stages:
        return
    row['role_id'] = None
    for stage in stages:
        if stage['id'] != requested or not valid(stage):
            continue
        if any(not quote.get('purpose') and stage['start'] <= quote['start'] and quote['end'] <= stage['end']
               for quote in row['evidence']):
            row['role_id'] = requested
