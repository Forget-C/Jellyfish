"""混排剧本按原位衔接声明式表格、原稿镜头和未编号正文。"""
from dataclasses import replace

from app.services.directing.errors import DirectingOutputError
from app.services.structured_script.declared import TableReview
from app.services.structured_script.shots import script_shots


def apply_tables(inputs, rows, rules):
    """规则不能覆盖已认出的原稿结构，也不能把表外正文吞作表格。"""
    review = TableReview()
    pending = {r.line.span for r in rows if r.issue == 'unrecognized'}
    patches = {}
    for rule in rules:
        try:
            parsed = review.split(inputs.raw_text, rule, allowed=inputs.authorized)
        except ValueError as exc:
            raise DirectingOutputError('表格范围或声明式规则无效') from exc
        if (not any(r.kind == 'shot' for r in parsed)
                or any(r.line.span not in pending or r.issue == 'unrecognized' for r in parsed)):
            raise DirectingOutputError('请核对表格原处和已识别的结构')
        patches.update({r.line.span: r for r in parsed})
        pending.difference_update(patches)
    return [patches.get(row.line.span, row) for row in rows]


def _shot_content(row):
    """只有一个明确的正文列时才把它作为场内内容，纯镜头信息按说明保留。"""
    kinds = row.fields.keys() & {'action', 'dialogue', 'screen_text'}
    if len(kinds) > 1 or ('dialogue' in kinds and 'speaker' not in row.fields):
        return replace(row, issue='column_mismatch')
    if kinds:
        return replace(row, kind=next(iter(kinds)))
    return replace(row, kind='note', fields=dict(row.fields, note=row.line))


def shot_content(rows):
    """靠原处区分同号镜头。仅把有明确上下级关系的内容关联到镜号。"""
    result, waits = [], []
    numbers = {r.line.evidence.unit: r.fields['shot_number'] for r in rows if 'shot_number' in r.fields}
    for shot in script_shots(rows):
        row = shot.row
        if row.kind in ('separator', 'table_header'):
            continue
        if row.issue == 'uncertain_shot':
            row = replace(row, issue=None)
        if row.kind in ('shot', 'table', 'requirement', 'duration', 'movement', 'camera', 'participants'):
            row = _shot_content(row)
        if row.issue:
            left, right = row.line.span
            waits.append(dict(start=left, end=right, excerpt=row.line.evidence.quote, format_issue=row.issue))
            continue
        if shot.shot_id in numbers:
            row = replace(row, fields=dict(row.fields, shot_number=numbers[shot.shot_id]))
        result.append(replace(row, scene_id=row.scene_id or 'opening'))
    return result, waits
