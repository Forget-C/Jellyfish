"""从已获准的原稿结构保留镜头归属。"""

import re
from dataclasses import dataclass, replace

from app.services.story_facts.coverage import Selection
from app.services.structured_script.locations import ScriptLocation
from app.services.structured_script.structure import ScriptRow


@dataclass(frozen=True)
class ShotLine:
    """保留每一行，原稿镜头以标题单元区分。"""

    row: ScriptRow
    shot_id: str | None
    scope: str | None = None
    targets: tuple[ScriptLocation, ...] = ()


_CAMERA = r'(?:建议|必须|要求|可选|禁止)?\s*'
_DETAILS = {
    'requirement': r'(?:拍摄|镜头)?要求[:：]\s*(?P<body>.+)',
    'movement': _CAMERA + r'(?:固定|推镜|拉镜|摇镜|跟拍|俯拍|仰拍|长镜头)',
    'camera': _CAMERA + r'(?:大?特写|[远全中近]景)',
    'duration': r'(?:估算时长|时长)?[：:]?\s*(?:约|预计|不超过|至少)?\s*\d+(?:\.\d+)?\s*(?:秒|s|分钟|毫秒|ms)',
}


def _details(row):
    line = row.line
    fields = row.fields.copy()
    if 'camera' in fields and re.fullmatch(_DETAILS['movement'], fields['camera'].evidence.quote):
        fields['movement'] = fields.pop('camera')
    # 要求内的逗号可能连接后续限制，只有硬分列符才能结束该字段。
    cells = r'\s*(?:拍摄|镜头)?要求[:：][^|｜\t]+|[^，,|｜\t]+'
    issue = row.issue
    number = fields['shot_number'].evidence
    end = number.offset + len(number.quote)
    if line.evidence.quote.lstrip(' |｜\t').startswith('第'):
        end = line.evidence.quote.index('镜', end) + 1
    for cell in re.compile(cells).finditer(line.evidence.quote, end):
        value = cell[0].strip().lstrip('：:').lstrip()
        if not value:
            continue
        for key, pattern in _DETAILS.items():
            if match := re.fullmatch(pattern, value):
                offset = cell.start() + cell[0].index(value)
                if key == 'requirement':
                    offset += match.start('body')
                    value = match['body']
                start = line.span[0] + offset
                item = Selection(line.evidence.unit, value, offset)
                span = start, start + len(value)
                if key in fields and fields[key].span != span:
                    issue = 'duplicate_detail'
                else:
                    fields[key] = ScriptLocation(item, span, line.units)
                break
        else:
            issue = 'unknown_detail'
    return replace(row, fields=fields, issue=issue)


def _scene_range(value, scenes):
    match = re.match(r'从?场\s*(\d+[A-Za-z]?)\s*[至到—-]\s*场\s*(\d+[A-Za-z]?)(?!\d)', value)
    if match:
        endpoints = [[i for i, scene in enumerate(scenes)
                      if 'scene_number' in scene.fields
                      and scene.fields['scene_number'].evidence.quote == number]
                     for number in match.groups()]
        if all(len(indices) == 1 for indices in endpoints):
            start, end = (indices[0] for indices in endpoints)
            return 'scenes', tuple(scene.line for scene in scenes[start:end + 1])
        return 'scenes', ()
    return None


def _scope(row, parent, scenes, shots):
    if 'requirement' not in row.fields:
        return None, ()
    text = row.line.evidence.quote.lstrip()
    value = row.fields['requirement'].evidence.quote
    if targets := _scene_range(value, scenes):
        return targets
    if text.startswith('全章要求'):
        return 'chapter', ()
    if text.startswith('本场要求'):
        return 'scene', tuple(scene.line for scene in scenes if scene.scene_id == row.scene_id)
    named = re.match(r'镜头?\s*(\d+[A-Za-z]?)(?![0-9A-Za-z])', value)
    if named:
        matches = [shot.line for shot in shots if shot.scene_id == row.scene_id
                   and shot.fields['shot_number'].evidence.quote == named[1]]
        return 'shot', tuple(matches) if len(matches) == 1 else ()
    return ('shot', (parent.line,)) if parent else ('local', (row.line,))


def _interludes(rows):
    # 仅标记同一场内两条标题之间的非缩进正文。
    previous = None
    pending = set()
    for index, row in enumerate(rows):
        if row.break_before or row.kind in ('scene', 'separator', 'table_header'):
            previous = None
        if row.kind == 'shot':
            if previous is not None and rows[previous].scene_id == row.scene_id:
                pending.update(range(previous + 1, index))
            previous = index
    return pending


def script_shots(rows: list[ScriptRow]) -> list[ShotLine]:
    """依原文顺序保留镜头和独立内容。"""
    shots = [r for r in rows if r.kind == 'shot' and 'shot_number' in r.fields]
    scenes = [r for r in rows if r.kind == 'scene']
    result = []
    parent = None
    in_table = False
    pending = _interludes(rows)
    for index, row in enumerate(rows):
        if row.break_before:
            parent = None
            in_table = False
        # 声明式表格允许在镜号之间插入缩进附注，下一行仍按原表头取列。
        in_table = row.kind == 'table_header' or (in_table and (
            (row.kind == 'requirement' and row.indent > 0)
            or bool(re.search(r'[|｜\t~;；¦·]', row.line.evidence.quote.strip()))))
        if row.kind == 'shot':
            parent = row = row if in_table or row.issue else _details(row)
        elif parent and (row.indent <= parent.indent or row.scene_id != parent.scene_id
                         or row.kind in ('scene', 'separator', 'table_header')):
            parent = None
        scope, targets = _scope(row, parent, scenes, shots)
        shot_id = parent.line.evidence.unit if parent and scope is None else None
        if scope == 'shot' and targets:
            shot_id = targets[0].evidence.unit
        if row.kind == 'shot':
            shot_id = row.line.evidence.unit
        if (index in pending and shot_id is None and not row.issue
                and row.kind in ('action', 'dialogue', 'screen_text')):
            row = replace(row, issue='uncertain_shot')
        result.append(ShotLine(row, shot_id, scope, targets))
    return result
