"""从已分场原稿取字。场内引用只由有效的逐处指代建立。"""
from dataclasses import replace
from uuid import uuid4

from app.schemas.structured_script import ScriptDraft
from app.services.directing.errors import DirectingOutputError
from app.services.structured_script.mapping import map_script
from app.services.structured_script.structure import script_structure
from app.services.structured_script.verbatim import check_verbatim


def _participants(inputs, start, end):
    text = inputs.raw_text

    def current(row):
        return not row.get('needs_review') and text[row['start']:row['end']] == row['excerpt']

    people = [*inputs.identities, *inputs.prior.get('identity_reading', [])]
    valid = {row['id'] for row in people if current(row)}
    refs = [*inputs.prior.get('references', []), *(r for p in inputs.identities for r in p.get('references', []))]
    for ref in refs:
        if not start <= ref['start'] < ref['end'] <= end:
            continue
        if (not current(ref) or not all(map(current, ref.get('evidence', [])))
                or ref.get('certainty') != '已确定' or not ref.get('targets')
                or not set(ref['targets']) <= valid):
            raise DirectingOutputError('请先核对参与者指代：' + ref['excerpt'])
        yield ref


def _content(row, refs, members):
    kind = row.kind
    attrs = {k: v.evidence.quote for k, v in row.fields.items() if k != kind}
    item = dict(id=str(uuid4()), kind=kind, text=row.fields[kind].evidence.quote,
                attributes=attrs, participant_ids=[], participation={})
    if kind == 'screen_text':
        return item
    start, end = row.fields['speaker' if kind == 'dialogue' else 'action'].span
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
    if kind == 'dialogue' and not item['participant_ids']:
        raise DirectingOutputError('请先核对说话人的指代：' + attrs['speaker'])
    return item


def convert_script(inputs):
    """按获准范围转换完整场次，拒绝把未识别行当作已转换。"""
    start, end = inputs.authorized[0]
    text = inputs.raw_text
    for row in inputs.classifications:
        if row['start'] < end and row['end'] > start and (
                row.get('needs_review') or '场次划分' in row.get('exclude', [])
                or row['category'] in ('文档信息', '背景设定', '待定事项') and '场次划分' not in row.get('keep', [])):
            raise DirectingOutputError('请核对原文用途并仅选择可转换的完整场次')
    rows = script_structure(text, allowed=inputs.authorized)
    refs = list(_participants(inputs, start, end))
    scenes, targets, fields = [], {}, {}
    members = {}
    for row in rows:
        if (row.issue or not row.scene_id or row.kind not in ('scene', 'action', 'dialogue', 'screen_text')
                or row.kind == 'scene' and row.fields.keys() - {'scene_number', 'heading'}
                or row.fields.keys() - {'scene_number', 'heading', 'action', 'dialogue',
                                        'speaker', 'performance', 'screen_text'}):
            raise DirectingOutputError('请核对原稿结构：' + row.line.evidence.quote)
        if row.kind == 'scene':
            members = {}
            target = dict(id=str(uuid4()), heading='', source_number='', participants=[], items=[])
            scenes.append(target)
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
    if not scenes or any(not scene['items'] for scene in scenes):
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
