"""从已分场原稿取字。场内引用只由有效的逐处指代建立。"""
from copy import deepcopy
from dataclasses import replace
from itertools import groupby
from uuid import uuid4

from app.services.structured_script.guidance import guidance_record
from app.schemas.structured_script import SCRIPT_CONTEXT, ScriptDraft
from app.output_tracing import script_step
from app.services.directing.errors import DirectingOutputError
from app.services.structured_script.mixed import shot_content
from app.services.structured_script.novel import NOTE_SCOPE, novel_rows, presentation_row
from app.services.structured_script.mapping import map_script
from app.services.structured_script.structure import script_structure
from app.services.structured_script.verbatim import check_verbatim


_DIALOGUE_ROLES = ('speaker', 'addressee', 'listener')


def _participants(inputs, start, end):
    text = inputs.raw_text

    def current(row):
        return not row.get('needs_review') and text[row['start']:row['end']] == row['excerpt']

    people = [*inputs.identities, *inputs.prior.get('identity_reading', [])]
    valid = {row['id'] for row in people if current(row)}
    manual = {(ref['start'], ref['end']): dict(ref, targets=ref['targets'] if ref.get('targets') is not None
                                               else [person['id']])
              for person in inputs.identities for ref in person.get('references', [])}
    automatic = [ref for ref in inputs.prior.get('references', []) if (ref['start'], ref['end']) not in manual]
    for ref in [*automatic, *manual.values()]:
        if not start <= ref['start'] < ref['end'] <= end:
            continue
        usable = current(ref) and all(map(current, ref.get('evidence', [])))
        pending = (usable and ref.get('certainty') in ('多候选', '有倾向', '未知')
                   and set(ref.get('targets') or []) <= valid)
        if ref.get('certainty') == '有意留白':
            usable = usable and not ref.get('targets') and ref.get('origin') in ('原文明示', '人工决定')
        else:
            usable = (usable and ref.get('certainty', '已确定') == '已确定' and ref.get('targets')
                      and set(ref['targets']) <= valid)
        yield ref, bool(usable), pending


def _end_of_layer(rows, index, end):
    """仅明示独立情境或回到现实的场头解除等待，普通换场仍可能延续同一层次。"""
    for i in range(index + 1, len(rows)):
        row = rows[i]
        if row.kind == 'scene' and (heading := row.fields.get('heading')):
            label = heading.evidence.quote.split()[0].rstrip('：:，,。')
            if label in ('回到现实', '返回现实', '现实', '独立情境'):
                return rows[i - 1].line.span[1]
    return end


def _missing_references(inputs, checks, row, spans):
    """未查并不等于每句均需补查。只拦截具体缺口和未判的动作主体。"""
    known = [(ref['start'], ref['end']) for ref, _, _ in checks]
    for gap in inputs.prior.get('reference_gaps', []):
        if (gap['start'], gap['end']) not in known and any(
                gap['start'] < b and gap['end'] > a for a, b in spans):
            yield gap
    if row.kind != 'action' or 'action' not in row.fields:
        return
    a, b = row.fields['action'].span
    if not any(unit['start'] < b and unit['end'] > a for unit in inputs.prior.get('unchecked_units', [])):
        return
    import re
    for match in re.finditer(r'(?:^|[，。！？；、\s])([他她它]们?)', inputs.raw_text[a:b]):
        left, right = a + match.start(1), a + match.end(1)
        if not any(x <= left and right <= y for x, y in known):
            yield dict(start=left, end=right, excerpt=match[1], issue='unchecked')


def _available_rows(inputs, rows, start, end, format_waits):
    """场内疑问按行暂停。场头本身未定时，不假设后续仍在同一叙事层。"""
    checks = list(_participants(inputs, start, end))
    ready, waits = [], []
    paused_until = start
    for index, row in enumerate(rows):
        left, right = row.line.span
        if left < paused_until:
            continue
        # 照录原话不推定话中所指，明示参与者的指代则需要逐处核对。
        spans = ([row.fields[k].span for k in _DIALOGUE_ROLES if k in row.fields]
                 if row.kind == 'dialogue' else [(left, right)])
        blockers = [(ref, pending) for ref, usable, pending in checks if not usable and any(
            ref['start'] < last and ref['end'] > first for first, last in spans)]
        missing = next(_missing_references(inputs, checks, row, spans), None)
        if not (blockers or missing) or row.kind == 'screen_text':
            ready.append(row)
            continue
        structural = row.kind == 'scene'
        paused_until = _end_of_layer(rows, index, end) if structural else right
        if missing:
            waits.append(dict(start=left, end=paused_until, structural=structural, reference_gap=missing,
                              excerpt=inputs.raw_text[left:paused_until]))
        for ref, pending in blockers:
            waits.append(dict(start=left, end=paused_until, structural=structural,
                              reference=ref, retainable=pending and not structural, excerpt=inputs.raw_text[left:paused_until]))
    if waits or format_waits:
        # 若场内全部内容等待，不能为该场交付一个空壳。
        populated = {row.scene_id for row in ready if row.kind != 'scene'}
        ready = [row for row in ready if row.scene_id in populated]
    refs = [ref for ref, usable, _ in checks if usable and any(
        row.line.span[0] <= ref['start'] < ref['end'] <= row.line.span[1] for row in ready)]
    return ready, refs, waits


def _content(row, refs, members):
    kind = row.kind
    attrs = {k: v.evidence.quote for k, v in row.fields.items() if k != kind}
    item = dict(id=str(uuid4()), kind=kind, text=row.fields[kind].evidence.quote,
                attributes=attrs, participant_ids=[], participation={})
    if kind == 'note' and 'category' in attrs:
        attrs['scope'] = NOTE_SCOPE[attrs['category']]
        return item
    if kind == 'screen_text':
        return item
    if kind == 'dialogue':
        for role in _DIALOGUE_ROLES:
            if role in row.fields:
                _bind(item, row.fields[role].span, refs, members, role)
    else:
        _bind(item, row.fields[kind].span, refs, members)
        if kind == 'sound' and 'source' in row.fields:
            _bind(item, row.fields['source'].span, refs, members, 'source')
    return item


def _bind(item, span, refs, members, role=None):
    """按本字段位置绑定参与者。同一人的真名、化名和代词不可互相替换。"""
    start, end = span
    matches = [ref for ref in refs if start <= ref['start'] < ref['end'] <= end]
    if role in _DIALOGUE_ROLES and not matches:
        raise DirectingOutputError('请先核对对白参与者的指代：' + item['attributes'][role])
    for ref in matches:
        if ref.get('certainty') in ('多候选', '有倾向', '未知'):
            continue
        for identity in ref['targets']:
            key = identity, ref.get('role_id'), ref['excerpt']
            member = members.setdefault(key, dict(id=str(uuid4()), identity_id=identity,
                                                  name=ref['excerpt'], role_id=key[1]))
            ident = member['id']
            if ident not in item['participant_ids']:
                item['participant_ids'].append(ident)
            if role:
                detail = item['participation'].setdefault(ident, dict(roles=[], modes=[]))
                if role not in detail['roles']:
                    detail['roles'].append(role)
                if role == 'source' and item['attributes'].get('restriction') == '仅出声':
                    detail['modes'] = ['voice']


def convert_script(inputs, llm, progress):
    """按获准范围转换完整场次，拒绝把未识别行当作已转换。"""
    if inputs.script_resume:
        return (*_resume(**deepcopy(inputs.script_resume)), None)
    start, end = inputs.authorized[0]
    text = inputs.raw_text
    for row in inputs.classifications:
        if row['start'] < end and row['end'] > start and (
                row.get('needs_review') or '场次划分' in row.get('exclude', [])
                or row['category'] in ('文档信息', '背景设定', '待定事项') and '场次划分' not in row.get('keep', [])):
            raise DirectingOutputError('请核对原文用途并仅选择可转换的完整场次')
    rows = [presentation_row(row) for row in script_structure(text, allowed=inputs.authorized)]
    if rows and all(row.kind == 'note' for row in rows):
        raise DirectingOutputError('仅有说明，请补写剧情或手动编写')
    if any(row.issue == 'unrecognized' for row in rows):
        rows = novel_rows(llm, inputs, rows, progress)
    else:
        script_step("existing_rules")
    rows, format_waits = shot_content(rows)
    repairs = [dict(field=key, original=value.original_span[0], corrected=value.span[0], excerpt=value.evidence.quote)
               for row in rows for key, value in row.fields.items()
               if key == 'location' and value.original_span and value.original_span[0] != value.span[0]]
    complete = rows
    rows, refs, waits = _available_rows(inputs, rows, start, end, format_waits)
    rows, boundary_waits = _pending_boundaries(inputs, rows, refs)
    waits.extend(boundary_waits)
    if boundary_waits:
        script_step("boundary_wait")
    waits.extend(format_waits)
    deferred = None
    # 保留原句只适用于有效但未能确定唯一指向的注解，不能补齐结构、格式或缺失依据。
    if waits and all(w.get('retainable') for w in waits) and not any(row.boundary_question for row in complete):
        known = [ref for ref, usable, _ in _participants(inputs, start, end) if usable]
        deferred = _candidate(inputs, complete, known, start, end, waits)
    if waits and not rows:
        return None, waits, repairs, deferred
    refs = [ref for ref in refs if not any(w['start'] <= ref['start'] < w['end'] for w in boundary_waits)]
    return _candidate(inputs, rows, refs, start, end), waits, repairs, deferred


def _equivalent_descriptions(inputs, rows, bindings):
    """合并限定在同一场内。不合并有指代、事实、连续性或保留要求的描写。"""
    if not any(row.equivalent_start is not None for row in rows):
        return {}
    protected = [*bindings, *inputs.prior.get('events', []), *inputs.prior.get('relations', []),
                 *inputs.prior.get('fact_waits', [])]
    origins = {rule['source'] for row in rows for rule in row.continuity}
    eligible = {}
    result = {}
    for row in rows:
        start, end = row.line.span
        if (row.kind != 'description' or row.fields.keys() != {'description'} or row.continuity
                or row.decisions or start in origins or inputs.script_guidance or inputs.suggestion.strip()
                or any(item['start'] < end and item['end'] > start for item in protected)):
            continue
        if row.equivalent_start is None:
            eligible[start] = row.scene_id
        elif eligible.get(row.equivalent_start) == row.scene_id:
            result[start] = row.equivalent_start
    return result


def _candidate(inputs, rows, refs, start, end, waits=()):
    text = inputs.raw_text
    scenes, targets, fields = [], {}, {}
    members = {}
    bindings = [*refs, *(w['reference'] for w in waits)]
    scene_id = None
    merged = _equivalent_descriptions(inputs, rows, bindings)
    for row in rows:
        offset = row.line.span[0]
        if offset in merged:
            targets[offset] = targets[merged[offset]]
            fields[f'{offset}:description'] = fields[f'{merged[offset]}:description']
            continue
        if (row.issue or not row.scene_id or row.kind not in ('scene', 'action', 'dialogue', 'screen_text', 'description', 'note', 'sound')
                or row.kind == 'scene' and row.fields.keys() - {'scene_number', 'heading'}
                or row.fields.keys() - {'scene_number', 'heading', 'action', 'dialogue',
                                        'speaker', 'addressee', 'listener', 'performance', 'screen_text', 'description', 'note',
                                        'sound', 'source', 'carrier', 'category'} - SCRIPT_CONTEXT):
            raise DirectingOutputError('请核对原稿结构：' + row.line.evidence.quote)
        if row.scene_id != scene_id:
            scene_id = row.scene_id
            members = {}
            target = dict(id=str(uuid4()), heading='', source_number='', participants=[], items=[])
            scenes.append(target)
        if row.kind == 'scene':
            for field, value in row.fields.items():
                target['source_number' if field == 'scene_number' else field] = value.evidence.quote
        else:
            target = _content(row, bindings, members)
            scenes[-1]['items'].append(target)
            scenes[-1]['participants'] = list(members.values())
        targets[row.line.span[0]] = target['id']
        for field in row.fields:
            if field == 'scene_number':
                value = target['source_number']
            elif field == 'heading':
                value = target['heading']
            elif field == row.kind:
                value = target['text']
            else:
                value = target['attributes'][field]
            fields[f'{row.line.span[0]}:{field}'] = value
    if not scenes or any(not any(item['kind'] != 'note' for item in scene['items']) for scene in scenes):
        raise DirectingOutputError('请选中包含场头及内容的完整场次')
    direct = map_script(rows)
    candidate = replace(direct, entries=tuple(
        replace(entry, text=fields[entry.target_id]) for entry in direct.entries))
    report = check_verbatim(text, direct, candidate)
    if report.differences or report.unverified:
        raise DirectingOutputError('原稿逐字核验未通过，请核对出处')
    links = []
    for entry in direct.entries:
        for source in entry.sources:
            left, right = source.span
            links.append(dict(target=targets[int(entry.target_id.split(':')[0])], field=entry.field,
                              start=left, end=right, excerpt=text[left:right]))
    notes = [note for note in inputs.explanations if note.get('start') is None
             or note['start'] < end and note['end'] > start]
    from app.services.structured_script.facts import script_facts
    facts = script_facts(inputs, rows, targets, scenes)
    continuity = [dict(rule, source=targets[rule['source']], target=targets[row.line.span[0]])
                  for row in rows for rule in row.continuity if rule['source'] in targets]
    return ScriptDraft(scenes=scenes, conversion=dict(task_id='', basis_version=inputs.script_basis,
                       pending_participants=[dict(target=targets[w['start']], reference=w['reference']) for w in waits],
                       guidance=list(guidance_record(inputs, links, rows)),
                       start=start, end=end, explanations=notes, references=refs, links=links, continuity=continuity, **facts)).model_dump()


def _pending_boundaries(inputs, rows, refs):
    """争议从本项暂停到本场末尾，明确的下一场不受影响。保留逐字核验后的片段供人工选择。"""
    ready, waits = [], []
    for _, group in groupby(rows, key=lambda r: r.scene_id):
        scene = list(group)
        index = next((i for i, r in enumerate(scene) if r.boundary_question), None)
        if index is None:
            ready.extend(scene)
            continue
        tail = scene[index:]
        start, end = tail[0].line.span[0], tail[-1].line.span[1]
        issue = dict(start=start, end=end, excerpt=inputs.raw_text[start:end], structural=True,
                     boundary_question=tail[0].boundary_question)
        waits.append(issue)
        if not any(r.kind not in ('scene', 'note') for r in scene[:index]):
            issue.update(start=scene[0].line.span[0], excerpt=inputs.raw_text[scene[0].line.span[0]:end])
            continue
        ready.extend(scene[:index])
        issue['after'] = len({row.scene_id for row in ready}) - 1
        if not any(r.boundary_question for r in tail[1:]) and any(r.kind != 'note' for r in tail):
            local = [ref for ref in refs if start <= ref['start'] < end]
            issue['segment'] = _candidate(inputs, tail, local, start, end)
    return ready, waits


def _resume(candidate, waits, repairs, decision):
    """仅拼回已核对片段，稳定的场次、内容标识和其他未决项保持原样。"""
    wait = next(w for w in waits if w['start'] == decision['start'] and w.get('segment'))
    segment = wait['segment']
    addition, = segment['scenes']
    index = wait['after']
    waits.remove(wait)
    if decision['placement'] == 'split':
        candidate['scenes'].insert(index + 1, addition)
        for other in waits:
            if other.get('after', -1) > index:
                other['after'] += 1
    else:
        scene = candidate['scenes'][index]
        scene['items'].extend(addition['items'])
        scene['participants'].extend(addition['participants'])
    for key in ('links', 'references', 'continuity'):
        candidate['conversion'].setdefault(key, []).extend(segment['conversion'].get(key, []))
        candidate['conversion'][key].sort(key=lambda row: row['start'])
    for key in ('events', 'relations', 'fact_waits'):
        saved = candidate['conversion'].setdefault(key, [])
        for source in segment['conversion'].get(key, []):
            prior = next((row for row in saved if row['fact'] == source['fact']), None)
            if prior:
                prior['targets'].extend(source['targets'])
            else:
                saved.append(source)
        saved.sort(key=lambda row: row['fact']['start'])
    return ScriptDraft.model_validate(candidate).model_dump(), waits, repairs
