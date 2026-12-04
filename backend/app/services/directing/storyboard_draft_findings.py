"""Locate independent naming, subject and field issues on a retained, schema-readable draft."""

from dataclasses import dataclass

from app.services.directing.storyboard_scope import SUBJECT_PORTS
from app.services.generation_canvas.catalog import CARD_TITLES


@dataclass(frozen=True)
class DraftFinding:
    kind: str
    path: tuple
    issue: dict[str, str]


def _pending_field(field, path, location):
    if field and field.get('state') in ('undecided', 'absent', 'not_applicable') and field.get('text'):
        return DraftFinding('pending_text', path, {
            'title': f'{location} · 待定或不适用字段',
            'explanation': '这段设计标为待定、明确没有或不适用，正文中仍有内容。',
            'decision': '请核对这是可保留的说明，还是影响其他镜头的剧情判断。',
            'context': field['text'],
        })
    return None


def _design_findings(designs, parent_path, location, names):
    for index, design in enumerate(designs):
        path = (*parent_path, 'designs', index)
        label = CARD_TITLES.get(design['card_type'], '设计卡')
        fields = design.get('fields', {})
        if (subject := design.get('object_id')) and design['card_type'] not in SUBJECT_PORTS:
            name = names.get(subject, '尚未登记的对象')
            yield DraftFinding('unsupported_subject', (*path, 'object_id'), {
                'title': f'{location} · {label}', 'explanation': f'{label}关联了“{name}”，这种设计不支持该角色关联。',
                'decision': '请核对设计正文是否已经完整表达了与该对象的关系。',
                'context': '\n'.join(field['text'] for field in fields.values() if field.get('text')),
            })
        for key, field in fields.items():
            if finding := _pending_field(field, (*path, 'fields', key), f'{location} · {label}'):
                yield finding
        for offset, phase in enumerate(design.get('phases', [])):
            if finding := _pending_field(phase.get('frame'), (*path, 'phases', offset, 'frame'), location):
                yield finding


def draft_findings(draft, objects, source_text):
    """Address related user decisions once and retain each affected field's exact location."""
    shots = draft.get('shots', [])
    missed = draft.get('missed_objects', [])
    names = {item['id']: item['name'] for item in [*objects, *missed]}
    findings = []
    for index, item in enumerate(missed):
        if item['name'] in item['excerpt']:
            continue
        location = '、'.join(f'镜头 {number:02d}' for number, shot in enumerate(shots, 1)
                            if item['id'] in shot.get('object_ids', []))
        explanation = f'补漏对象「{item["name"]}」未出现在原文摘录中。'
        if item['kind'] == 'character' and location:
            explanation += '角色身份确认后，才能核对这些镜头的角色引用。'
        findings.append(DraftFinding('object_name', ('missed_objects', index, 'name'), {
            'title': location or '补漏对象命名', 'explanation': explanation,
            'decision': f'重新生成整份分镜，将重做全部 {len(shots)} 个镜头。',
            'context': item['excerpt'] if item['excerpt'] in source_text else '',
        }))
    for index, shot in enumerate(shots):
        location = f'镜头 {index + 1:02d}'
        path = ('shots', index)
        for key in ('visible_result', 'estimated_duration', 'narrative_role', 'beat'):
            if finding := _pending_field(shot.get(key), (*path, key), location):
                findings.append(finding)
        findings.extend(_design_findings(shot.get('designs', []), path, location, names))
    findings.extend(_design_findings(draft.get('designs', []), (), '全场共享设计', names))
    return findings
