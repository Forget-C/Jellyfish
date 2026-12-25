"""从已分场原稿取字。场内引用只由有效的逐处指代建立。"""
from dataclasses import replace
from uuid import uuid4

from app.schemas.structured_script import SCRIPT_CONTEXT, ScriptDraft
from app.services.directing.errors import DirectingOutputError
from app.services.structured_script.novel import NOTE_SCOPE, novel_rows, presentation_row
from app.services.structured_script.mapping import map_script
from app.services.structured_script.structure import script_structure
from app.services.structured_script.verbatim import check_verbatim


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
        if ref.get('certainty') == '有意留白':
            usable = usable and not ref.get('targets') and ref.get('origin') in ('原文明示', '人工决定')
        else:
            usable = (usable and ref.get('certainty', '已确定') == '已确定' and ref.get('targets')
                      and set(ref['targets']) <= valid)
        yield ref, bool(usable)


def _available_rows(inputs, rows, start, end):
    """场内疑问按行暂停。场头本身未定时，不假设后续仍在同一叙事层。"""
    checks = list(_participants(inputs, start, end))
    ready, waits = [], []
    for row in rows:
        left, right = row.line.span
        # 照录原话不需要推定话中所指，只有说话人的不确定性会改变这条对白。
        first, last = row.fields['speaker'].span if row.kind == 'dialogue' and 'speaker' in row.fields else (left, right)
        blockers = [ref for ref, usable in checks if not usable and ref['start'] < last and ref['end'] > first]
        if not blockers or row.kind == 'screen_text':
            ready.append(row)
            continue
        structural = row.kind == 'scene'
        for ref in blockers:
            waits.append(dict(start=left, end=end if structural else right, structural=structural,
                              reference=ref, excerpt=inputs.raw_text[left:end if structural else right]))
        if structural:
            break
    if waits:
        # 若场内全部内容等待，不能为该场交付一个空壳。
        populated = {row.scene_id for row in ready if row.kind != 'scene'}
        ready = [row for row in ready if row.scene_id in populated]
    refs = [ref for ref, usable in checks if usable and any(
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
    start, end = row.fields['speaker' if kind == 'dialogue' else kind].span
    for ref in refs:
        if start <= ref['start'] and ref['end'] <= end:
            for identity in ref['targets']:
                key = identity, ref.get('role_id')
                member = members.setdefault(key, dict(id=str(uuid4()), identity_id=identity,
                                                      name=ref['excerpt'], role_id=key[1]))
                if member['id'] not in item['participant_ids']:
                    item['participant_ids'].append(member['id'])
                if kind == 'dialogue':
                    item['participation'][member['id']] = dict(roles=['speaker'])
    if kind == 'dialogue' and not item['participant_ids'] and not any(
            ref.get('certainty') == '有意留白' and start <= ref['start'] < ref['end'] <= end for ref in refs):
        raise DirectingOutputError('请先核对说话人的指代：' + attrs['speaker'])
    return item


def convert_script(inputs, llm):
    """按获准范围转换完整场次，拒绝把未识别行当作已转换。"""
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
    if any(row.issue == 'unrecognized' for row in rows) and all(
            row.issue in (None, 'unrecognized') for row in rows):
        rows = novel_rows(llm, inputs, rows)
    elif rows and all(row.kind in ('screen_text', 'sound', 'note') and not row.scene_id for row in rows):
        rows = [replace(row, scene_id='opening') for row in rows]
    rows, refs, waits = _available_rows(inputs, rows, start, end)
    if waits and not rows:
        return None, waits
    return _candidate(inputs, rows, refs, start, end), waits


def _candidate(inputs, rows, refs, start, end):
    text = inputs.raw_text
    scenes, targets, fields = [], {}, {}
    members = {}
    scene_id = None
    for row in rows:
        if (row.issue or not row.scene_id or row.kind not in ('scene', 'action', 'dialogue', 'screen_text', 'description', 'note', 'sound')
                or row.kind == 'scene' and row.fields.keys() - {'scene_number', 'heading'}
                or row.fields.keys() - {'scene_number', 'heading', 'action', 'dialogue',
                                        'speaker', 'performance', 'screen_text', 'description', 'note',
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
            target = _content(row, refs, members)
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
        left, right = entry.sources[0].span
        links.append(dict(target=targets[int(entry.target_id.split(':')[0])], field=entry.field,
                          start=left, end=right, excerpt=text[left:right]))
    notes = [note for note in inputs.explanations if note.get('start') is None
             or note['start'] < end and note['end'] > start]
    return ScriptDraft(scenes=scenes, conversion=dict(task_id='', basis_version=inputs.script_basis,
                       start=start, end=end, explanations=notes, references=refs, links=links)).model_dump()
