"""按原稿行拆分可靠结构。整行用于正文覆盖，字段仅作引用。"""

import re
from dataclasses import dataclass, replace

from app.services.directing.errors import DirectingOutputError
from app.services.story_facts.coverage import Selection, Span
from app.services.story_facts.source_structure import source_structure
from app.services.story_facts.source_units import source_units
from app.services.structured_script.locations import (
    ScriptLocation, authorized_ranges, locate_script_sources,
)


@dataclass(frozen=True)
class ScriptRow:
    """场次标识取自本稿场界位置，当前场序与原稿场号独立。"""

    line: ScriptLocation
    fields: dict[str, ScriptLocation]
    kind: str
    scene_id: str | None
    scene_order: int | None
    indent: int
    issue: str | None = None
    break_before: bool = False
    boundary_question: str = ''
    equivalent_start: int | None = None
    continuity: tuple[dict, ...] = ()
    decisions: tuple[tuple[dict, dict], ...] = ()


def _heading_fields(heading, item):
    marker = heading.marker
    number = re.search(r'\d+[A-Za-z]?|[零一二三四五六七八九十百]+', marker.quote)
    value = Selection(item.unit, number[0], marker.offset + number.start())
    line = item.quote
    if '镜' in marker.quote:
        fields = {'shot_number': value}
        if heading.camera:
            fields['camera'] = Selection(item.unit, heading.camera.quote, heading.camera.offset)
        if heading.duration:
            fields['duration'] = Selection(item.unit, heading.duration.quote, heading.duration.offset)
        return 'shot', fields, None
    start = marker.offset + len(marker.quote)
    title = line[start:].strip(' ，,：:|｜\t')
    fields = {'scene_number': value}
    if title:
        fields['heading'] = Selection(item.unit, title, line.index(title, start))
    return 'scene', fields, None


_LABELS = {'镜头要求': 'requirement', '景别': 'camera', '时长': 'duration',
           '运镜': 'movement', '拍法': 'movement', '画面': 'action',
           '场头': 'heading', '场号': 'scene_number', '说话人': 'speaker',
           '全章要求': 'requirement', '本场要求': 'requirement', '要求': 'requirement',
           '拍摄要求': 'requirement', '参与者': 'participants', '表演提示': 'performance',
           '动作': 'action', '画面文字': 'screen_text', '字幕': 'screen_text',
           '台词': 'dialogue', '对白': 'dialogue'}
_SPEECH = re.compile(
    r'\s*(?:(?:对白|台词)\s*[:：]\s*)?(?P<speaker>[\w·]+)\s*'
    r'(?P<performance>（[^）]+）|\([^)]+\))?\s*[:：]\s*(?P<dialogue>.*?)\s*$'
)


def _content(item):
    text = item.quote
    if re.fullmatch(r'\s*(?:-{3,}|={3,}|\*{3,})\s*', text):
        return 'separator', {}, None
    label = re.match(r'\s*(\w+)\s*[:：]\s*(.*?)\s*$', text)
    speech = _SPEECH.fullmatch(text)
    if label and label[1] in _LABELS and not (speech and speech.start('speaker') > label.start(1)):
        kind = _LABELS[label[1]]
        if not label[2]:
            return kind, {}, 'missing_value'
        row_kind = 'scene' if kind in ('heading', 'scene_number') else kind
        return row_kind, {kind: Selection(item.unit, label[2], label.start(2))}, None
    if speech and speech['speaker'] not in ('场记', '统计', '上集说明', '备注', '说明', '时间', '地点'):
        fields = {k: Selection(item.unit, v, speech.start(k))
                  for k, v in speech.groupdict().items() if v}
        cue = re.match(r'(（[^）]+）|\([^)]+\))\s*(.*)', speech['dialogue'])
        if cue:
            key = 'inline_performance' if 'performance' in fields else 'performance'
            start = speech.start('dialogue')
            fields[key] = Selection(item.unit, cue[1], start)
            fields.pop('dialogue')
            if cue[2]:
                fields['dialogue'] = Selection(item.unit, cue[2], start + cue.start(2))
        return 'dialogue', fields, None if 'dialogue' in fields else 'missing_value'
    return 'unknown', {}, 'unrecognized'


_COLUMNS = {**_LABELS, '镜号': 'shot_number', '镜头': 'shot_number', '角色': 'speaker'}


def column_field(label):
    """固定表头含义优先，声明式规则不能改写。"""
    return _COLUMNS.get(label)


def _cells(item):
    text = item.quote
    if not re.search(r'[|｜\t]', text.strip()):
        return []
    cells = []
    for match in re.finditer(r'(?:^|(?<=[|｜\t]))[^|｜\t]*', text):
        value = match[0].strip()
        cells.append(Selection(item.unit, value, match.start() + match[0].index(value)))
    if text.strip().startswith(('|', '｜')):
        cells.pop(0)
    if cells and text.strip().endswith(('|', '｜')):
        cells.pop()
    return cells


def _table(cells, columns):
    names = [column_field(cell.quote) for cell in cells]
    if len(names) >= 2 and all(names) and len(set(names)) == len(names):
        return 'table_header', {}, None, names
    if columns and cells:
        fields = {k: v for k, v in zip(columns, cells) if v.quote}
        issue = None if len(fields) == len(columns) == len(cells) else 'column_mismatch'
        kind = 'shot' if 'shot_number' in fields else 'table'
        if kind == 'table' and ('scene_number' in fields or 'heading' in fields):
            kind = 'scene'
        return kind, fields, issue, columns
    return None


def _parse(item, heading, columns):
    table = _table(_cells(item), columns)
    if table:
        return table
    # 将整行逗号替换为等宽分隔符以复用场镜语境判定，证据仍取原稿。
    if not heading and re.match(r'\s*(?:场次?|镜头?)\s*\d+[A-Za-z]?[，,]', item.quote):
        heading = next(iter(source_structure(item.quote.replace('，', '|').replace(',', '|'))), None)
    if heading and heading.marker:
        return *_heading_fields(heading, item), None
    return *_content(item), None


def _lines(source, allowed):
    """部分获准的行只交付片段，未获准的行打断上下级关系。"""
    ranges = authorized_ranges(source, allowed)
    lines = []
    for key, (start, end) in source_units(source).items():
        fragments = [(max(a, start), min(b, end)) for a, b in ranges if a < end and b > start]
        for left, right in fragments or [(start, end)]:
            lines.append(Selection(key, source[left:right], left - start))
    return locate_script_sources(source, lines, allowed=allowed)


def script_structure(source: str, *, allowed: list[Span]) -> list[ScriptRow]:
    """仅从可用整行提取，缺少依据的行保留原句供核对。"""
    headings = {h.line.unit: h for h in source_structure(source)}
    located = _lines(source, allowed)
    units = source_units(source)
    rows = []
    parent_indent, parent_kind, speaker = 0, None, None
    scene = columns = None
    order = 0
    numbered_label = False
    gap = False
    for line in located:
        if line.issue or line.span != units[line.evidence.unit]:
            scene = columns = parent_kind = speaker = None
            gap = True
            if not line.issue:
                rows.append((line, {}, 'unknown', None, None, 0, 'partial_line', gap))
            continue
        item = line.evidence
        indent = len(item.quote) - len(item.quote.lstrip())
        kind, fields, issue, columns = _parse(item, headings.get(item.unit), columns)
        # 紧随独立场号的场头标签补充同一场，保留两行各自的原处。
        if numbered_label and not gap and not columns and set(fields) == {'heading'}:
            kind = 'heading'
        elif kind == 'scene':
            scene = item.unit
            order += 1
        elif kind == 'separator':
            scene = None
        numbered_label = not columns and set(fields) == {'scene_number'}
        if kind == 'speaker':
            parent_indent, parent_kind, speaker = indent, 'dialogue', fields.get('speaker')
        elif kind in ('action', 'dialogue', 'screen_text'):
            if kind == 'dialogue' and 'speaker' not in fields:
                if speaker and indent > parent_indent:
                    fields['speaker'] = speaker
                else:
                    issue = issue or 'missing_speaker'
            parent_indent, parent_kind, speaker = indent, kind, fields.get('speaker')
        elif parent_kind and indent > parent_indent and kind == 'unknown' and item.unit not in headings:
            kind = parent_kind
            fields = {kind: Selection(item.unit, item.quote.strip(), indent)}
            if speaker:
                fields['speaker'] = speaker
            issue = None
        else:
            parent_kind = speaker = None
        rows.append((line, fields, kind, scene, order if scene else None, indent, issue, gap))
        gap = False
    evidence = [v for _, fields, *_ in rows for v in fields.values()]
    values = iter(locate_script_sources(source, evidence, allowed=allowed))
    return [ScriptRow(line, {key: next(values) for key in fields}, *rest)
            for line, fields, *rest in rows]


def locate_field(line, field, offset):
    """只在同一原句内纠正唯一摘录的起点。语义、跨句归属和重复摘录不能猜测。"""
    if field is None:
        raise DirectingOutputError('缺少地点原文')
    quote = field.evidence.quote
    start, end = line.span
    if not start <= offset <= end - len(quote) or line.evidence.quote.count(quote) != 1:
        raise DirectingOutputError('请核对地点在本句中的位置')
    return replace(field, original_span=(offset, offset + len(quote)))
